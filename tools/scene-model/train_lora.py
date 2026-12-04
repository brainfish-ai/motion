"""LoRA (or full) fine-tune of a small code model on the scene-writing dataset, with TRL + PEFT.

    python3 train_lora.py --config config.yaml
    python3 train_lora.py --config config.yaml --max-steps 3 --cpu --max-length 1024 --limit 8   # smoke test, no GPU

Reads train.jsonl from build_dataset.py (chat `messages`: system, user, assistant). The loss is on the
assistant reply only (prompt/completion format). Writes the adapter (and optionally the merged model) to output_dir.
"""
from __future__ import annotations
import argparse, json, os, sys, time
from pathlib import Path

import yaml


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=str(Path(__file__).with_name("config.yaml")))
    ap.add_argument("--data")
    ap.add_argument("--output-dir")
    ap.add_argument("--max-steps", type=int)
    ap.add_argument("--limit", type=int, help="use only the first N training rows")
    ap.add_argument("--max-length", type=int)
    ap.add_argument("--cpu", action="store_true", help="force CPU, fp32 (smoke test)")
    ap.add_argument("--mode", choices=["lora", "full"])
    ap.add_argument("--merge", action="store_true", help="also save a merged full model at the end")
    ap.add_argument("--init-adapter", help="resume LoRA training from an existing adapter dir")
    a = ap.parse_args()
    cfg = yaml.safe_load(Path(a.config).read_text())
    for k in ("data", "output_dir", "max_steps", "max_length", "mode"):
        if getattr(a, k.replace("-", "_")) is not None:
            cfg[k] = getattr(a, k)
    if a.init_adapter:
        cfg["init_adapter"] = a.init_adapter
    import torch
    from datasets import Dataset
    from peft import LoraConfig
    from trl import SFTConfig, SFTTrainer

    rows = [json.loads(l) for l in (Path(cfg["data"]) / "train.jsonl").read_text().splitlines() if l.strip()]
    if a.limit:
        rows = rows[: a.limit]
    ds = Dataset.from_list([{"prompt": r["messages"][:2], "completion": r["messages"][2:]} for r in rows])
    print(f"{len(ds)} training rows", flush=True)

    use_cuda = torch.cuda.is_available() and not a.cpu
    bf16 = use_cuda and torch.cuda.is_bf16_supported()
    # TRL/transformers renamed these between versions: warmup_ratio -> warmup_steps (float < 1 = ratio), torch_dtype -> dtype
    fields = SFTConfig.__dataclass_fields__
    warm = {"warmup_ratio": cfg["warmup_ratio"]} if "warmup_ratio" in fields else {"warmup_steps": cfg["warmup_ratio"]}
    import transformers
    dtype_key = "dtype" if int(transformers.__version__.split(".")[0]) >= 5 else "torch_dtype"
    args = SFTConfig(
        output_dir=cfg["output_dir"],
        num_train_epochs=cfg["epochs"],
        max_steps=cfg.get("max_steps") or -1,
        per_device_train_batch_size=cfg["per_device_batch_size"],
        gradient_accumulation_steps=cfg["grad_accum"],
        learning_rate=float(cfg["learning_rate"]),
        lr_scheduler_type="cosine",
        **warm,
        weight_decay=cfg.get("weight_decay", 0.0),
        max_length=cfg["max_length"],
        bf16=bf16,
        fp16=False,
        gradient_checkpointing=cfg.get("gradient_checkpointing", True),
        logging_steps=cfg.get("logging_steps", 10),
        save_strategy="epoch" if not cfg.get("max_steps") else "no",
        save_total_limit=2,
        report_to=cfg.get("report_to", "none"),
        completion_only_loss=True,
        use_cpu=not use_cuda,
        dataloader_num_workers=2 if use_cuda else 0,
        seed=cfg.get("seed", 1),
        model_init_kwargs={dtype_key: torch.bfloat16 if bf16 else torch.float32, "attn_implementation": "sdpa"},
    )
    peft_cfg = None
    model = cfg["model"]
    if cfg["mode"] == "lora" and cfg.get("init_adapter"):
        from peft import PeftModel
        from transformers import AutoModelForCausalLM
        dtype = torch.bfloat16 if bf16 else torch.float32
        base = AutoModelForCausalLM.from_pretrained(cfg["model"], **{dtype_key: dtype})
        model = PeftModel.from_pretrained(base, cfg["init_adapter"], is_trainable=True)
        print(f"resuming LoRA from {cfg['init_adapter']}", flush=True)
        # already a PeftModel: do not pass a fresh LoraConfig
    elif cfg["mode"] == "lora":
        peft_cfg = LoraConfig(r=cfg["lora_r"], lora_alpha=cfg["lora_alpha"], lora_dropout=cfg["lora_dropout"], bias="none", task_type="CAUSAL_LM",
                              target_modules=cfg["lora_targets"])
    trainer = SFTTrainer(model=model, args=args, train_dataset=ds, peft_config=peft_cfg)
    if cfg["mode"] == "lora":
        trainer.model.print_trainable_parameters()
    t0 = time.time()
    trainer.train()
    dt = time.time() - t0
    trainer.save_model(cfg["output_dir"])
    print(f"done in {dt:.0f}s ({dt / max(1, trainer.state.global_step):.2f}s/step, {trainer.state.global_step} steps)", flush=True)
    if a.merge and cfg["mode"] == "lora":
        merged = trainer.model.merge_and_unload()
        merged.save_pretrained(Path(cfg["output_dir"]) / "merged")
        trainer.processing_class.save_pretrained(Path(cfg["output_dir"]) / "merged")
        print("merged model saved to", Path(cfg["output_dir"]) / "merged")


if __name__ == "__main__":
    main()
