//! Image generation over the OpenAI-compatible routes that model gateways expose.

use crate::provider::{HttpProvider, ProviderError};
use crate::routing::{ImageApi, ImageEndpoint, ImageSizing};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde_json::{Value, json};
use std::time::Duration;

const MAX_BODY_BYTES: usize = 64 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Debug, Clone)]
pub struct ImageJob {
    pub model: String,
    pub prompt: String,
    pub width: u32,
    pub height: u32,
    /// The supported shape to ask for, as `width:height`.
    pub aspect_ratio: Option<String>,
    pub seed: Option<u64>,
    /// Reference images as data URLs.
    pub refs: Vec<String>,
    pub temperature: f64,
    pub max_tokens: u32,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Image {
    pub bytes: Vec<u8>,
    pub mime: &'static str,
}

/// A response is billed whether or not it held a usable image, so the price
/// travels beside the result.
#[derive(Debug)]
pub struct ImageReply {
    pub image: Result<Image, ProviderError>,
    pub cost_usd: Option<f64>,
}

/// The supported `width:height` closest to the requested shape. A panorama takes the
/// closest one that is no wider, so fitting it only trims the top and bottom and the
/// left and right edges still join.
pub fn aspect_ratio(
    width: u32,
    height: u32,
    supported: &[String],
    panorama: bool,
) -> Option<String> {
    let wanted = (f64::from(width.max(1)) / f64::from(height.max(1))).ln();
    let shapes: Vec<(f64, &String)> = supported
        .iter()
        .filter_map(|shape| {
            let (w, h) = shape.split_once(':')?;
            let ratio = w.parse::<f64>().ok()? / h.parse::<f64>().ok()?;
            (ratio.is_finite() && ratio > 0.0).then(|| (ratio.ln(), shape))
        })
        .collect();
    let closest = |keep: &dyn Fn(f64) -> bool| {
        shapes
            .iter()
            .filter(|(ratio, _)| keep(*ratio))
            .min_by(|a, b| (a.0 - wanted).abs().total_cmp(&(b.0 - wanted).abs()))
            .map(|(_, shape)| (*shape).clone())
    };
    closest(&|ratio| !panorama || ratio <= wanted + 1.0e-9).or_else(|| closest(&|_| true))
}

/// Whether a request is for an equirectangular panorama, which is twice as wide as high.
pub fn is_panorama(sky: bool, prompt: &str, width: u32, height: u32) -> bool {
    let lower = prompt.to_lowercase();
    let named = sky || lower.contains("equirectangular") || lower.contains("panorama");
    named && (f64::from(width) / f64::from(height.max(1)) - 2.0).abs() < 0.02
}

/// Center-crops to the shape of `width` x `height`, then resizes to exactly that size.
pub fn fit(image: Image, width: u32, height: u32) -> Result<Image, String> {
    let source = image::load_from_memory(&image.bytes)
        .map_err(|e| format!("the returned image could not be read: {e}"))?;
    let (from_w, from_h) = (source.width(), source.height());
    if (from_w, from_h) == (width, height) {
        return Ok(image);
    }
    let scaled = |value: u32, by: u32, per: u32| {
        let exact = u64::from(value) * u64::from(by) / u64::from(per.max(1));
        u32::try_from(exact).unwrap_or(u32::MAX).max(1)
    };
    let crop_w = from_w.min(scaled(from_h, width, height));
    let crop_h = from_h.min(scaled(from_w, height, width));
    let fitted = source
        .crop_imm((from_w - crop_w) / 2, (from_h - crop_h) / 2, crop_w, crop_h)
        .resize_exact(width, height, image::imageops::FilterType::Lanczos3);
    let mut bytes = std::io::Cursor::new(Vec::new());
    fitted
        .write_to(&mut bytes, image::ImageFormat::Png)
        .map_err(|e| format!("the image could not be resized: {e}"))?;
    Ok(Image {
        bytes: bytes.into_inner(),
        mime: "image/png",
    })
}

pub fn size_tier(width: u32, height: u32) -> &'static str {
    match width.max(height) {
        0..=1024 => "1K",
        1025..=2048 => "2K",
        _ => "4K",
    }
}

fn request_body(api: ImageApi, job: &ImageJob) -> Value {
    let reference = |url: &String| json!({"type": "image_url", "image_url": {"url": url}});
    let mut body = match api.endpoint {
        ImageEndpoint::ChatCompletions => {
            let content = if job.refs.is_empty() {
                json!(job.prompt)
            } else {
                let mut parts = vec![json!({"type": "text", "text": job.prompt})];
                parts.extend(job.refs.iter().map(reference));
                json!(parts)
            };
            let mut body = json!({
                "model": job.model,
                "messages": [{"role": "user", "content": content}],
                "modalities": ["image", "text"],
                "stream": false,
                "max_tokens": job.max_tokens,
            });
            if api.omit_temperature != Some(true) {
                body["temperature"] = job.temperature.into();
            }
            body
        }
        ImageEndpoint::ImagesGenerations => {
            let mut body = json!({
                "model": job.model,
                "prompt": job.prompt,
                "n": 1,
            });
            if api.sizing == ImageSizing::None {
                body["size"] = format!("{}x{}", job.width, job.height).into();
            }
            if !job.refs.is_empty() {
                body["input_references"] = job.refs.iter().map(reference).collect();
            }
            body
        }
    };
    if let Some(seed) = job.seed {
        body["seed"] = seed.into();
    }
    let ratio = job.aspect_ratio.clone();
    let tier = size_tier(job.width, job.height);
    match api.sizing {
        ImageSizing::None => {}
        ImageSizing::ImageConfig if api.endpoint == ImageEndpoint::ImagesGenerations => {
            body["resolution"] = tier.into();
            if let Some(ratio) = ratio {
                body["aspect_ratio"] = ratio.into();
            }
        }
        ImageSizing::ImageConfig => {
            body["image_config"] = json!({"image_size": tier});
            if let Some(ratio) = ratio {
                body["image_config"]["aspect_ratio"] = ratio.into();
            }
        }
        ImageSizing::GoogleProviderOptions => {
            body["providerOptions"] = json!({"google": {"imageConfig": {"imageSize": tier}}});
            if let Some(ratio) = ratio {
                body["providerOptions"]["google"]["imageConfig"]["aspectRatio"] = ratio.into();
            }
        }
    }
    body
}

enum Source<'a> {
    Encoded(&'a str),
    Remote(&'a str),
}

fn source(item: &Value) -> Option<Source<'_>> {
    let link = item["image_url"]["url"]
        .as_str()
        .or_else(|| item["image_url"].as_str())
        .or_else(|| item["url"].as_str());
    if let Some(link) = link {
        return Some(
            if link.starts_with("https://") || link.starts_with("http://") {
                Source::Remote(link)
            } else {
                Source::Encoded(link)
            },
        );
    }
    item["b64_json"]
        .as_str()
        .or_else(|| item["data"].as_str())
        .map(Source::Encoded)
}

/// The first image in a chat completion or an images response.
fn first_image(body: &Value) -> Option<Source<'_>> {
    let message = &body["choices"][0]["message"];
    [&message["images"], &message["content"], &body["data"]]
        .into_iter()
        .filter_map(Value::as_array)
        .flatten()
        .find_map(source)
}

/// What the response says the image cost. A gateway billing the caller's own
/// upstream key reports its charge as zero and puts the price in other fields, so
/// the first positive amount wins. Zero is returned only when a charge field says
/// zero and no field says more.
fn reported_cost(body: &Value) -> Option<f64> {
    let amount = |value: &Value| {
        value
            .as_f64()
            .or_else(|| value.as_str()?.trim().parse().ok())
            .filter(|cost: &f64| cost.is_finite() && *cost >= 0.0)
    };
    let usage = &body["usage"];
    let charged = [
        &usage["cost"],
        &body["provider_metadata"]["gateway"]["cost"],
        &body["choices"][0]["message"]["provider_metadata"]["gateway"]["cost"],
    ];
    let market = [
        &usage["cost_details"]["upstream_inference_cost"],
        &usage["market_cost"],
    ];
    charged
        .iter()
        .chain(&market)
        .find_map(|value| amount(value).filter(|cost| *cost > 0.0))
        .or_else(|| charged.iter().find_map(|value| amount(value)))
}

pub fn sniff(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.len() > 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

fn verified(bytes: Vec<u8>) -> Result<Image, ProviderError> {
    let mime = sniff(&bytes)
        .ok_or_else(|| ProviderError::Protocol("the returned data is not an image".into()))?;
    Ok(Image { bytes, mime })
}

fn decode(encoded: &str) -> Result<Image, ProviderError> {
    let payload = match encoded.strip_prefix("data:") {
        Some(rest) => rest
            .split_once(";base64,")
            .map(|(_, data)| data)
            .ok_or_else(|| ProviderError::Protocol("image data URL is not base64".into()))?,
        None => encoded,
    };
    let compact: String = payload
        .chars()
        .filter(|c| !c.is_ascii_whitespace())
        .collect();
    let bytes = STANDARD
        .decode(compact)
        .map_err(|_| ProviderError::Protocol("image data is not valid base64".into()))?;
    verified(bytes)
}

fn network(error: reqwest::Error) -> ProviderError {
    ProviderError::Network(error.without_url().to_string())
}

async fn read_limited(mut response: reqwest::Response) -> Result<Vec<u8>, ProviderError> {
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network)? {
        if bytes.len() + chunk.len() > MAX_BODY_BYTES {
            return Err(ProviderError::Protocol("response is too large".into()));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

fn is_loopback(url: &reqwest::Url) -> bool {
    matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))
}

impl HttpProvider {
    /// Downloads an image a provider linked to. The request carries no key.
    async fn download(&self, link: &str) -> Result<Image, ProviderError> {
        let local_provider = reqwest::Url::parse(&self.base_url).is_ok_and(|u| is_loopback(&u));
        let allowed = move |url: &reqwest::Url| {
            url.scheme() == "https" || (local_provider && is_loopback(url))
        };
        let url = reqwest::Url::parse(link)
            .ok()
            .filter(|url| allowed(url))
            .ok_or_else(|| ProviderError::Protocol("the image link must use https".into()))?;
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(TIMEOUT)
            .redirect(reqwest::redirect::Policy::custom(move |attempt| {
                if attempt.previous().len() < 3 && allowed(attempt.url()) {
                    attempt.follow()
                } else {
                    attempt.stop()
                }
            }))
            .build()
            .map_err(network)?;
        let response = client.get(url).send().await.map_err(network)?;
        if !response.status().is_success() {
            return Err(ProviderError::Status {
                status: response.status().as_u16(),
                message: "could not download the image".into(),
                retry_after: None,
            });
        }
        verified(read_limited(response).await?)
    }

    async fn post_image(&self, api: ImageApi, job: &ImageJob) -> Result<Value, ProviderError> {
        let route = match api.endpoint {
            ImageEndpoint::ChatCompletions => "chat/completions",
            ImageEndpoint::ImagesGenerations => "images/generations",
        };
        let response = self
            .authorise(self.client.post(format!("{}/{route}", self.base_url)))
            .timeout(TIMEOUT)
            .json(&request_body(api, job))
            .send()
            .await
            .map_err(network)?;
        let response = self.check(response).await?;
        serde_json::from_slice(&read_limited(response).await?)
            .map_err(|e| ProviderError::Protocol(e.to_string()))
    }

    fn redact(&self, text: &str) -> String {
        let text = match &self.key {
            Some(key) if !key.expose().is_empty() => text.replace(key.expose(), "[redacted]"),
            _ => text.to_string(),
        };
        text.chars().take(200).collect()
    }

    pub async fn generate_image(&self, api: ImageApi, job: &ImageJob) -> ImageReply {
        let body = match self.post_image(api, job).await {
            Ok(body) => body,
            Err(error) => {
                return ImageReply {
                    image: Err(error),
                    cost_usd: None,
                };
            }
        };
        let image = match first_image(&body) {
            Some(Source::Encoded(data)) => decode(data),
            Some(Source::Remote(link)) => self.download(link).await,
            None => {
                let said = body["error"]["message"]
                    .as_str()
                    .or_else(|| body["choices"][0]["message"]["content"].as_str())
                    .or_else(|| body["choices"][0]["message"]["refusal"].as_str())
                    .filter(|t| !t.trim().is_empty());
                Err(ProviderError::Protocol(match said {
                    Some(said) => format!("no image was returned: {}", self.redact(said)),
                    None => "no image was returned".into(),
                }))
            }
        };
        ImageReply {
            image,
            cost_usd: reported_cost(&body),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_nearest_supported_shape() {
        let shipped = crate::routing::Routing::default().image_aspect_ratios;
        let shape = |w, h| aspect_ratio(w, h, &shipped, false).unwrap();
        assert_eq!(shape(1024, 1024), "1:1");
        assert_eq!(shape(2048, 1024), "16:9");
        assert_eq!(shape(1024, 1536), "2:3");
        assert_eq!(size_tier(1024, 512), "1K");
        assert_eq!(size_tier(2048, 1024), "2K");
        assert_eq!(size_tier(4096, 4096), "4K");
    }

    #[test]
    fn a_panorama_is_never_given_a_wider_shape_than_asked() {
        let shapes: Vec<String> = ["16:9", "21:10", "1:1"].map(String::from).into();
        assert_eq!(
            aspect_ratio(2048, 1024, &shapes, false).as_deref(),
            Some("21:10")
        );
        assert_eq!(
            aspect_ratio(2048, 1024, &shapes, true).as_deref(),
            Some("16:9")
        );
        let wide = [String::from("21:9")];
        assert_eq!(
            aspect_ratio(2048, 1024, &wide, true).as_deref(),
            Some("21:9")
        );
        assert_eq!(aspect_ratio(2048, 1024, &[], true), None);
    }

    #[test]
    fn panoramas_are_two_to_one_and_named_as_such() {
        assert!(is_panorama(true, "dusk", 2048, 1024));
        assert!(is_panorama(false, "an Equirectangular studio", 4096, 2048));
        assert!(!is_panorama(true, "dusk", 1024, 1024));
        assert!(!is_panorama(false, "walnut", 2048, 1024));
    }

    #[test]
    fn temperature_is_omitted_only_when_configured() {
        let job = ImageJob {
            model: "any/model".into(),
            prompt: "walnut".into(),
            width: 1024,
            height: 1024,
            aspect_ratio: Some("1:1".into()),
            seed: None,
            refs: Vec::new(),
            temperature: 0.5,
            max_tokens: 8192,
        };
        for (omit_temperature, sent) in [(Some(true), false), (Some(false), true), (None, true)] {
            let api = ImageApi {
                omit_temperature,
                ..ImageApi::default()
            };
            let body = request_body(api, &job);
            assert_eq!(
                body.get("temperature").is_some(),
                sent,
                "{omit_temperature:?}"
            );
            assert_eq!(body["max_tokens"], 8192);
        }
    }

    #[test]
    fn a_positive_charge_is_reported_as_is() {
        let body = json!({"usage": {"cost": 0.0336, "market_cost": 0.05}});
        assert_eq!(reported_cost(&body), Some(0.0336));
        let gateway = json!({"provider_metadata": {"gateway": {"cost": "0.0123"}}});
        assert_eq!(reported_cost(&gateway), Some(0.0123));
        let nested = json!({
            "usage": {"cost": 0},
            "choices": [{"message": {"provider_metadata": {"gateway": {"cost": "0.02"}}}}],
        });
        assert_eq!(reported_cost(&nested), Some(0.02));
    }

    #[test]
    fn own_key_calls_fall_back_to_the_market_price() {
        let body = json!({
            "usage": {"cost": 0, "is_byok": true, "market_cost": 0.042831},
            "provider_metadata": {"gateway": {"cost": "0"}},
        });
        assert_eq!(reported_cost(&body), Some(0.042831));
        let text = json!({"usage": {"cost": 0, "market_cost": "0.042831"}});
        assert_eq!(reported_cost(&text), Some(0.042831));
    }

    #[test]
    fn upstream_cost_comes_before_market_cost() {
        let body = json!({"usage": {
            "cost": 0,
            "is_byok": true,
            "cost_details": {"upstream_inference_cost": 0.038088},
            "market_cost": 0.05,
        }});
        assert_eq!(reported_cost(&body), Some(0.038088));
    }

    #[test]
    fn no_positive_amount_is_zero_or_unknown() {
        let zero = json!({
            "usage": {"cost": 0, "market_cost": 0, "cost_details": {"upstream_inference_cost": 0}},
            "provider_metadata": {"gateway": {"cost": "0"}},
        });
        assert_eq!(reported_cost(&zero), Some(0.0));
        assert_eq!(
            reported_cost(&json!({"usage": {"prompt_tokens": 12}})),
            None
        );
        assert_eq!(reported_cost(&json!({})), None);
    }
}
