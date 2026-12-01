use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, ToSocketAddrs};
use std::sync::Arc;

use url::Url;

use crate::media::decoder::{DecodedFrame, MediaDecoder, PixelFormatData};

pub const MAX_URL_LENGTH: usize = 2048;
pub const MAX_REDIRECT_HOPS: usize = 3;
const DEFAULT_HTTPS_PORT: u16 = 443;
const DEFAULT_HTTP_PORT: u16 = 80;

pub fn is_blocked_ipv4(ip: Ipv4Addr) -> bool {
    let octets = ip.octets();
    let is_cgnat = octets[0] == 100 && (octets[1] & 0b1100_0000) == 64;
    let is_benchmark = octets[0] == 198 && (octets[1] == 18 || octets[1] == 19);
    let is_ietf_reserved = octets[0] >= 240;

    ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_documentation()
        || ip.is_unspecified()
        || ip.is_multicast()
        || is_cgnat
        || is_benchmark
        || is_ietf_reserved
}

pub fn is_blocked_ipv6(ip: Ipv6Addr) -> bool {
    if let Some(mapped_v4) = ip.to_ipv4_mapped() {
        return is_blocked_ipv4(mapped_v4);
    }
    let segments = ip.segments();
    let is_unique_local = (segments[0] & 0xfe00) == 0xfc00; // fc00::/7 includes fd00::/8
    let is_unicast_link_local = (segments[0] & 0xffc0) == 0xfe80; // fe80::/10
    let is_documentation = segments[0] == 0x2001 && segments[1] == 0x0db8;

    ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || is_unique_local
        || is_unicast_link_local
        || is_documentation
}

pub fn validate_ip_public(ip: IpAddr) -> Result<(), String> {
    let blocked = match ip {
        IpAddr::V4(v4) => is_blocked_ipv4(v4),
        IpAddr::V6(v6) => is_blocked_ipv6(v6),
    };
    if blocked {
        return Err(format!(
            "Chặn địa chỉ IP nội bộ / nhạy cảm (SSRF Guard): {ip}"
        ));
    }
    Ok(())
}

pub fn validate_web_source_url_syntax_and_ip(raw_url: &str) -> Result<(Url, u16), String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_URL_LENGTH {
        return Err("Đường dẫn URL nguồn Web rỗng hoặc vượt quá độ dài cho phép".to_string());
    }

    let parsed = Url::parse(trimmed).map_err(|e| format!("URL không hợp lệ: {e}"))?;
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Err(format!(
            "Chỉ cho phép giao thức http/https (từ chối '{scheme}://')"
        ));
    }

    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Từ chối URL chứa thông tin xác thực nhúng".to_string());
    }

    let host = parsed
        .host()
        .ok_or_else(|| "URL thiếu tên miền đích".to_string())?;

    match host {
        url::Host::Ipv4(v4) => validate_ip_public(IpAddr::V4(v4))?,
        url::Host::Ipv6(v6) => validate_ip_public(IpAddr::V6(v6))?,
        url::Host::Domain(domain) => {
            let lower = domain.trim_end_matches('.').to_ascii_lowercase();
            if lower.is_empty()
                || lower == "localhost"
                || lower.ends_with(".localhost")
                || lower.ends_with(".local")
                || lower.ends_with(".internal")
                || lower == "metadata.google.internal"
            {
                return Err(format!(
                    "Từ chối tên miền cục bộ hoặc metadata nội bộ: {domain}"
                ));
            }
        }
    }

    let default_port = if scheme == "https" {
        DEFAULT_HTTPS_PORT
    } else {
        DEFAULT_HTTP_PORT
    };
    let port = parsed.port().unwrap_or(default_port);
    Ok((parsed, port))
}

pub fn validate_web_source_url(raw_url: &str) -> Result<Url, String> {
    let (parsed, port) = validate_web_source_url_syntax_and_ip(raw_url)?;
    if let Some(domain) = parsed.domain() {
        let addrs: Vec<_> = (domain, port)
            .to_socket_addrs()
            .map_err(|e| format!("Không thể phân giải DNS cho '{domain}': {e}"))?
            .collect();
        if addrs.is_empty() {
            return Err(format!("Tên miền '{domain}' không trả về địa chỉ IP nào"));
        }
        for sock_addr in addrs {
            validate_ip_public(sock_addr.ip())?;
        }
    }
    Ok(parsed)
}

pub fn validate_redirect_hop(next_url: &str, hop_index: usize) -> Result<Url, String> {
    if hop_index >= MAX_REDIRECT_HOPS {
        return Err(format!(
            "Vượt quá số lần chuyển hướng tối đa ({MAX_REDIRECT_HOPS})"
        ));
    }
    validate_web_source_url(next_url)
}

pub struct WebOverlaySource {
    validated_url: Url,
    fps: u32,
    slate_frame: DecodedFrame,
}

impl WebOverlaySource {
    pub fn open(raw_url: &str, fps: u32) -> Result<Self, String> {
        let validated_url = validate_web_source_url(raw_url)?;
        let clamped_fps = fps.clamp(1, 60);
        let rgba = Arc::new(vec![18_u8, 22_u8, 34_u8, 255_u8].repeat(64 * 64));
        Ok(Self {
            validated_url,
            fps: clamped_fps,
            slate_frame: DecodedFrame {
                width: 64,
                height: 64,
                pts_ms: 0,
                pixels: PixelFormatData::Rgba8(rgba),
            },
        })
    }

    pub fn url(&self) -> &Url {
        &self.validated_url
    }

    pub fn fps(&self) -> u32 {
        self.fps
    }
}

impl MediaDecoder for WebOverlaySource {
    fn decode_next_frame(&mut self, target_pts_ms: u64) -> Result<Option<DecodedFrame>, String> {
        let mut frame = self.slate_frame.clone();
        frame.pts_ms = target_pts_ms;
        Ok(Some(frame))
    }

    fn seek_ms(&mut self, _position_ms: u64) -> Result<(), String> {
        Ok(())
    }

    fn duration_ms(&self) -> Option<u64> {
        None
    }

    fn backend_name(&self) -> &'static str {
        "web-offscreen-phase3"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_dangerous_schemes_and_private_loopback_metadata_ips() {
        let blocked_cases = [
            "file:///etc/passwd",
            "gopher://1.1.1.1:70/",
            "dict://1.1.1.1:2628/",
            "javascript:alert(1)",
            "http://127.0.0.1:8080/admin",
            "http://[::1]:45720/ws",
            "http://[::ffff:127.0.0.1]/secret",
            "http://10.0.0.12/internal",
            "http://172.16.31.5/internal",
            "http://192.168.1.100/router",
            "http://169.254.169.254/latest/meta-data/",
            "http://[::ffff:169.254.169.254]/latest/meta-data/",
            "http://[fd00::1234]/mesh",
            "http://[fe80::1]/link-local",
            "http://localhost:5174/",
            "http://stage-controller.local/status",
            "https://user:pass@93.184.216.34/overlay",
        ];

        for raw in blocked_cases {
            assert!(
                validate_web_source_url_syntax_and_ip(raw).is_err(),
                "Expected SSRF validator to block: {raw}"
            );
        }
    }

    #[test]
    fn allows_public_http_and_https_ip_targets_and_caps_redirect_hops() {
        assert!(validate_web_source_url("https://93.184.216.34/stage-banner").is_ok());
        assert!(validate_web_source_url("http://1.1.1.1/health").is_ok());
        assert!(validate_redirect_hop("https://93.184.216.34/hop1", 0).is_ok());
        assert!(validate_redirect_hop("https://93.184.216.34/hop4", MAX_REDIRECT_HOPS).is_err());
    }
}
