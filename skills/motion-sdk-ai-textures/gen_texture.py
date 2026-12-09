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
import re
from typing import Optional, Sequence, Tuple

try:
    from PIL import Image
    PIL_AVAILABLE = True
except ImportError:
    PIL_AVAILABLE = False


def generate_texture(
    prompt: str,
    output_path: str,
    reference_images: Sequence[str] = (),
    aspect_ratio: Optional[str] = None,
    image_size: str = "1K",
    provider: str = "gateway",
    max_retries: int = 2,
    panorama: bool = False,
) -> None:
    """
    Generate a texture image using Nano Banana 3.
    
    Args:
        prompt: Text description of the texture to generate
        output_path: Where to save the generated image
        reference_images: Optional paths to reference images
        aspect_ratio: Optional aspect ratio (e.g. "1:1", "16:9", "21:9")
        image_size: Image size ("1K", "2K", "4K")
        provider: Provider to use ("gateway" or "openrouter")
        max_retries: Max retries if dimensions don't match aspect ratio
        panorama: Enable panorama mode (21:9 4K -> 2:1 equirect with seam blend)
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
    
    # Panorama mode: force 21:9 4K
    if panorama:
        if not PIL_AVAILABLE:
            print("Error: --panorama requires PIL/Pillow. Install: pip install Pillow", file=sys.stderr)
            sys.exit(1)
        aspect_ratio = "21:9"
        image_size = "4K"
    
    # Both providers use the same request shape
    for attempt in range(max_retries + 1):
        image_data, mime_type = _generate_image(
            content, aspect_ratio, image_size, provider
        )
        
        # Validate dimensions if aspect ratio was requested
        if aspect_ratio and not panorama and attempt < max_retries:
            w, h = _get_image_dimensions(image_data)
            if not _check_aspect_ratio(w, h, aspect_ratio):
                print(
                    f"Warning: Got {w}x{h} but expected {aspect_ratio}, retrying ({attempt + 1}/{max_retries})...",
                    file=sys.stderr
                )
                continue
        
        # Panorama post-processing
        if panorama:
            image_data = _process_panorama(image_data)
        
        # Save the image
        with open(output_path, "wb") as f:
            f.write(image_data)
        
        print(f"Saved {output_path} ({len(image_data)} bytes, {mime_type})")
        return
    
    # If we get here, all retries failed dimension check
    print(
        f"Warning: Aspect ratio mismatch persisted after {max_retries} retries. Saved anyway.",
        file=sys.stderr
    )


def _generate_image(
    content: list,
    aspect_ratio: Optional[str],
    image_size: str,
    provider: str,
) -> Tuple[bytes, str]:
    """
    Generate image with either provider.
    Both use the same OpenAI-compatible request shape.
    Returns (image_bytes, mime_type).
    """
    # Get API credentials
    if provider == "gateway":
        api_key = os.environ.get("AI_GATEWAY_API_KEY") or os.environ.get("VERCEL_OIDC_TOKEN")
        if not api_key:
            print(
                "Error: AI_GATEWAY_API_KEY or VERCEL_OIDC_TOKEN not set",
                file=sys.stderr
            )
            print("Run: npx vercel env pull", file=sys.stderr)
            sys.exit(1)
        url = "https://ai-gateway.vercel.sh/v1/chat/completions"
    else:  # openrouter
        api_key = os.environ.get("OPENROUTER_API_KEY")
        if not api_key:
            print("Error: OPENROUTER_API_KEY not set", file=sys.stderr)
            sys.exit(1)
        url = "https://openrouter.ai/api/v1/chat/completions"
    
    # Build request body (same shape for both providers)
    body = {
        "model": "google/gemini-nano-banana-3",
        "messages": [{"role": "user", "content": content}],
        "modalities": ["image", "text"],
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
    request = urllib.request.Request(
        url,
        data=json.dumps(body).encode(),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json"
        }
    )
    
    try:
        response = urllib.request.urlopen(request, timeout=300)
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
    
    # Decode image from data URL
    data_url = images[0]["image_url"]["url"]
    # Extract MIME type from data URL (e.g., "data:image/jpeg;base64,...")
    mime_match = re.match(r"data:([^;]+);base64,", data_url)
    mime_type = mime_match.group(1) if mime_match else "image/jpeg"
    
    image_data = base64.b64decode(data_url.split(",", 1)[1])
    
    # Print usage stats
    usage = result.get("usage", {})
    print(f"Provider: {provider}, Usage: {json.dumps(usage)}", file=sys.stderr)
    
    return image_data, mime_type


def _get_image_dimensions(image_data: bytes) -> Tuple[int, int]:
    """Extract width and height from image bytes (PNG or JPEG)."""
    # PNG: width and height are at bytes 16-23 (big-endian)
    if image_data.startswith(b'\x89PNG'):
        w = int.from_bytes(image_data[16:20], 'big')
        h = int.from_bytes(image_data[20:24], 'big')
        return w, h
    
    # JPEG: scan for SOF marker (0xFFC0)
    if image_data.startswith(b'\xff\xd8'):
        i = 2
        while i < len(image_data) - 8:
            if image_data[i] == 0xFF:
                marker = image_data[i + 1]
                # SOF0, SOF1, SOF2 markers
                if marker in (0xC0, 0xC1, 0xC2):
                    h = int.from_bytes(image_data[i + 5:i + 7], 'big')
                    w = int.from_bytes(image_data[i + 7:i + 9], 'big')
                    return w, h
                # Skip to next marker
                length = int.from_bytes(image_data[i + 2:i + 4], 'big')
                i += length + 2
            else:
                i += 1
    
    # Fallback: return 0,0 if we can't parse
    return 0, 0


def _check_aspect_ratio(w: int, h: int, aspect_str: str) -> bool:
    """Check if dimensions match the requested aspect ratio (within 5% tolerance)."""
    if w == 0 or h == 0:
        return True  # Can't validate, assume OK
    
    # Parse aspect ratio (e.g., "16:9", "1:1", "21:9")
    parts = aspect_str.split(":")
    if len(parts) != 2:
        return True  # Invalid format, can't validate
    
    try:
        aspect_w = float(parts[0])
        aspect_h = float(parts[1])
    except ValueError:
        return True  # Can't parse, assume OK
    
    expected_ratio = aspect_w / aspect_h
    actual_ratio = w / h
    
    # Allow 5% tolerance
    return abs(actual_ratio - expected_ratio) / expected_ratio < 0.05


def _process_panorama(image_data: bytes) -> bytes:
    """
    Process 21:9 panorama into 2:1 equirect:
    1. Squeeze width to exactly 2x height
    2. Blend left/right wrap seam
    3. Soften top/bottom ~4% (poles)
    """
    import io
    from PIL import Image, ImageFilter
    
    # Load image
    img = Image.open(io.BytesIO(image_data))
    w, h = img.size
    print(f"Processing panorama: {w}x{h} -> 2:1 equirect", file=sys.stderr)
    
    # 1. Squeeze width to 2x height
    target_w = h * 2
    img = img.resize((target_w, h), Image.Resampling.LANCZOS)
    
    # 2. Blend wrap seam (left/right edges)
    # Create seamless horizontal wrap by blending the edges
    blend_width = max(16, target_w // 100)  # ~1% of width
    
    # Extract left and right edges
    left_edge = img.crop((0, 0, blend_width, h))
    right_edge = img.crop((target_w - blend_width, 0, target_w, h))
    
    # Blend them together
    for x in range(blend_width):
        alpha = x / blend_width  # 0 to 1
        for y in range(h):
            left_px = left_edge.getpixel((x, y))
            right_px = right_edge.getpixel((blend_width - 1 - x, y))
            
            if isinstance(left_px, int):  # Grayscale
                blended = int(left_px * (1 - alpha) + right_px * alpha)
            else:  # RGB/RGBA
                blended = tuple(
                    int(left_px[i] * (1 - alpha) + right_px[i] * alpha)
                    for i in range(len(left_px))
                )
            
            left_edge.putpixel((x, y), blended)
    
    # Paste blended edge back
    img.paste(left_edge, (0, 0))
    
    # 3. Soften top/bottom ~4% (poles are malformed)
    pole_height = max(8, int(h * 0.04))
    
    # Top pole
    top = img.crop((0, 0, target_w, pole_height))
    top = top.filter(ImageFilter.GaussianBlur(radius=3))
    img.paste(top, (0, 0))
    
    # Bottom pole
    bottom = img.crop((0, h - pole_height, target_w, h))
    bottom = bottom.filter(ImageFilter.GaussianBlur(radius=3))
    img.paste(bottom, (0, h - pole_height))
    
    # Save back to bytes
    output = io.BytesIO()
    img.save(output, format="JPEG", quality=95)
    return output.getvalue()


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
        help="Aspect ratio (e.g. 1:1, 16:9, 21:9). NOT 2:1 (use --panorama)"
    )
    parser.add_argument(
        "--size",
        default="1K",
        help="Image size: 1K, 2K, or 4K (default: 1K). Max 4K. Note: 2K may return ~1K."
    )
    parser.add_argument(
        "--provider",
        default="gateway",
        choices=["gateway", "openrouter"],
        help="Provider (default: gateway = Vercel AI Gateway)"
    )
    parser.add_argument(
        "--max-retries",
        type=int,
        default=2,
        help="Max retries if aspect ratio doesn't match (default: 2)"
    )
    parser.add_argument(
        "--panorama",
        action="store_true",
        help="Panorama mode: 21:9 4K -> 2:1 equirect with seam blend (requires PIL)"
    )
    
    args = parser.parse_args()
    
    generate_texture(
        prompt=args.prompt,
        output_path=args.output,
        reference_images=args.references,
        aspect_ratio=args.aspect,
        image_size=args.size,
        provider=args.provider,
        max_retries=args.max_retries,
        panorama=args.panorama
    )


if __name__ == "__main__":
    main()
