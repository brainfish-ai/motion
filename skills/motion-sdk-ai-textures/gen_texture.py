#!/usr/bin/env python3
"""
Generate textures with Google Gemini Nano Banana 3.
Supports Vercel AI Gateway (default) and OpenRouter (fallback).
API keys read from env vars; never printed or committed.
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
    image_size: str = "1024x1024",
    provider: str = "gateway",
) -> None:
    """
    Generate a texture image using Nano Banana 3.
    
    Args:
        prompt: Text description of the texture to generate
        output_path: Where to save the generated image
        reference_images: Optional paths to reference images
        aspect_ratio: Optional aspect ratio (e.g. "1:1", "16:9")
        image_size: Image size ("1024x1024", "2048x2048", "512x512")
        provider: Provider to use ("gateway" or "openrouter")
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
    
    if provider == "gateway":
        _generate_with_gateway(prompt, content, output_path, image_size)
    elif provider == "openrouter":
        _generate_with_openrouter(prompt, content, output_path, aspect_ratio, image_size)
    else:
        print(f"Error: Unknown provider '{provider}'", file=sys.stderr)
        sys.exit(1)


def _generate_with_gateway(
    prompt: str,
    content: list,
    output_path: str,
    image_size: str,
) -> None:
    """Generate with Vercel AI Gateway."""
    # Get API key from environment
    api_key = os.environ.get("AI_GATEWAY_API_KEY") or os.environ.get("VERCEL_OIDC_TOKEN")
    if not api_key:
        print(
            "Error: AI_GATEWAY_API_KEY or VERCEL_OIDC_TOKEN environment variable not set",
            file=sys.stderr
        )
        print("Run: npx vercel env pull", file=sys.stderr)
        sys.exit(1)
    
    # Build request body for AI Gateway
    body = {
        "model": "google/gemini-nano-banana-3",
        "messages": [{"role": "user", "content": content}],
        "modalities": ["text", "image"],
    }
    
    # AI Gateway uses provider-specific options for size
    if image_size:
        body["extra_body"] = {
            "google": {
                "imageSize": image_size
            }
        }
    
    request = urllib.request.Request(
        "https://ai-gateway.vercel.sh/v1/chat/completions",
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
    
    # Extract image from AI Gateway response
    message = result["choices"][0]["message"]
    images = message.get("images", [])
    
    if not images:
        text = message.get("content", "")[:300]
        print(f"No image generated; text response: {text}", file=sys.stderr)
        sys.exit(2)
    
    # Decode and save (AI Gateway returns PNG in data URI)
    image_url = images[0]["image_url"]["url"]
    image_data = base64.b64decode(image_url.split(",", 1)[1])
    
    with open(output_path, "wb") as f:
        f.write(image_data)
    
    # Print usage stats
    usage = result.get("usage", {})
    print(f"Saved {output_path} via AI Gateway")
    print(f"Usage: {json.dumps(usage)}")


def _generate_with_openrouter(
    prompt: str,
    content: list,
    output_path: str,
    aspect_ratio: Optional[str],
    image_size: str,
) -> None:
    """Generate with OpenRouter (fallback provider)."""
    api_key = os.environ.get("OPENROUTER_API_KEY")
    if not api_key:
        print("Error: OPENROUTER_API_KEY environment variable not set", file=sys.stderr)
        sys.exit(1)
    
    # Build request body for OpenRouter
    body = {
        "model": "google/gemini-nano-banana-3",
        "messages": [{"role": "user", "content": content}],
        "modalities": ["image", "text"],
    }
    
    # Add image config for OpenRouter
    image_config = {}
    if aspect_ratio:
        image_config["aspect_ratio"] = aspect_ratio
    if image_size:
        image_config["image_size"] = image_size
    if image_config:
        body["image_config"] = image_config
    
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
    
    # Extract image from OpenRouter response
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
    print(f"Saved {output_path} via OpenRouter")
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
        help="Aspect ratio (OpenRouter only, e.g. 1:1, 16:9)"
    )
    parser.add_argument(
        "--size",
        default="1024x1024",
        help="Image size (default: 1024x1024, also: 2048x2048, 512x512)"
    )
    parser.add_argument(
        "--provider",
        default="gateway",
        choices=["gateway", "openrouter"],
        help="Provider (default: gateway = Vercel AI Gateway)"
    )
    
    args = parser.parse_args()
    
    generate_texture(
        prompt=args.prompt,
        output_path=args.output,
        reference_images=args.references,
        aspect_ratio=args.aspect,
        image_size=args.size,
        provider=args.provider
    )


if __name__ == "__main__":
    main()
