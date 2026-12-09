#!/usr/bin/env python3
"""
Generate textures with Google Gemini Nano Banana 3 via OpenRouter.
API key read from OPENROUTER_API_KEY env var; never printed or committed.
"""
import os
import sys
import json
import base64
import urllib.request
import argparse
from typing import Optional, Sequence


def generate_texture(
    prompt: str,
    output_path: str,
    reference_images: Sequence[str] = (),
    aspect_ratio: Optional[str] = None,
    image_size: str = "1K",
    effort: str = "minimal",
) -> None:
    """
    Generate a texture image using Nano Banana 3.
    
    Args:
        prompt: Text description of the texture to generate
        output_path: Where to save the generated image (JPEG from OpenRouter)
        reference_images: Optional paths to reference images
        aspect_ratio: Optional aspect ratio (e.g. "1:1", "16:9")
        image_size: Image size preset ("1K", "2K", etc.)
        effort: Generation effort level ("minimal", "low", "medium", "high")
    """
    # Build message content
    content = [{"type": "text", "text": prompt}]
    
    # Add reference images if provided
    for ref_path in reference_images:
        with open(ref_path, "rb") as f:
            img_bytes = f.read()
        b64 = base64.b64encode(img_bytes).decode()
        mime = "image/png" if ref_path.endswith(".png") else "image/jpeg"
        content.append({
            "type": "image_url",
            "image_url": {"url": f"data:{mime};base64,{b64}"}
        })
    
    # Build request body
    body = {
        "model": "google/gemini-nano-banana-3",
        "messages": [{"role": "user", "content": content}],
        "modalities": ["image", "text"],
        "reasoning": {"effort": effort}
    }
    
    # Add image config
    image_config = {}
    if aspect_ratio:
        image_config["aspect_ratio"] = aspect_ratio
    if image_size:
        image_config["image_size"] = image_size
    if image_config:
        body["image_config"] = image_config
    
    # Make request
    api_key = os.environ.get("OPENROUTER_API_KEY")
    if not api_key:
        print("Error: OPENROUTER_API_KEY environment variable not set", file=sys.stderr)
        sys.exit(1)
    
    request = urllib.request.Request(
        "https://openrouter.ai/api/v1/chat/completions",
        data=json.dumps(body).encode(),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json"
        }
    )
    
    try:
        response = urllib.request.urlopen(request, timeout=240)
        result = json.load(response)
    except urllib.error.HTTPError as e:
        error_body = e.read()[:500].decode(errors='replace')
        print(f"HTTP {e.code}: {error_body}", file=sys.stderr)
        sys.exit(1)
    except Exception as e:
        print(f"Error: {e}", file=sys.stderr)
        sys.exit(1)
    
    # Extract image
    message = result["choices"][0]["message"]
    images = message.get("images", [])
    
    if not images:
        text = message.get("content", "")[:300]
        print(f"No image generated; text response: {text}", file=sys.stderr)
        sys.exit(2)
    
    # Decode and save (OpenRouter returns JPEG bytes in data URI)
    image_url = images[0]["image_url"]["url"]
    image_data = base64.b64decode(image_url.split(",", 1)[1])
    
    with open(output_path, "wb") as f:
        f.write(image_data)
    
    # Print usage stats
    usage = result.get("usage", {})
    print(f"Saved {output_path}")
    print(f"Usage: {json.dumps(usage)}")


def main():
    parser = argparse.ArgumentParser(
        description="Generate textures with Gemini Nano Banana 3"
    )
    parser.add_argument("output", help="Output image path")
    parser.add_argument("prompt", help="Texture description")
    parser.add_argument(
        "--ref",
        action="append",
        default=[],
        dest="references",
        help="Reference image path (can be used multiple times)"
    )
    parser.add_argument(
        "--aspect",
        help="Aspect ratio (e.g. 1:1, 16:9)"
    )
    parser.add_argument(
        "--size",
        default="1K",
        help="Image size preset (default: 1K)"
    )
    parser.add_argument(
        "--effort",
        default="minimal",
        choices=["minimal", "low", "medium", "high"],
        help="Generation effort (default: minimal)"
    )
    
    args = parser.parse_args()
    
    generate_texture(
        prompt=args.prompt,
        output_path=args.output,
        reference_images=args.references,
        aspect_ratio=args.aspect,
        image_size=args.size,
        effort=args.effort
    )


if __name__ == "__main__":
    main()
