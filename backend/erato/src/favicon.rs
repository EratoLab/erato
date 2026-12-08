//! Produce browser icon formats from one local branding snapshot.
use std::io::Cursor;
use std::sync::{Arc, LazyLock};

use axum::body::Bytes;
use base64::{Engine, engine::general_purpose::STANDARD};
use eyre::{Result, eyre};
use image::codecs::ico::{IcoEncoder, IcoFrame};
use image::{DynamicImage, ExtendedColorType, ImageFormat, RgbaImage, imageops};
use resvg::{tiny_skia, usvg};

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum Variant {
    Ico,
    Svg,
    Touch,
}

impl Variant {
    pub fn from_filename(name: &str) -> Option<Self> {
        match name {
            "favicon.ico" => Some(Self::Ico),
            "favicon.svg" => Some(Self::Svg),
            "apple-touch-icon.png" => Some(Self::Touch),
            _ => None,
        }
    }

    pub fn media_type(self) -> &'static str {
        match self {
            Self::Ico => "image/x-icon",
            Self::Svg => "image/svg+xml",
            Self::Touch => "image/png",
        }
    }
}

pub fn convert(bytes: &Bytes, source_type: &str, variant: Variant) -> Result<Bytes> {
    let image = if source_type == "image/svg+xml" {
        let mut options = usvg::Options::default();
        options.image_href_resolver.resolve_string = Box::new(|_, _| None);
        if variant != Variant::Svg {
            static FONTS: LazyLock<Arc<usvg::fontdb::Database>> = LazyLock::new(|| {
                let mut fonts = usvg::fontdb::Database::new();
                fonts.load_system_fonts();
                Arc::new(fonts)
            });
            options.fontdb = FONTS.clone();
        }
        let tree = usvg::Tree::from_data(bytes, &options)?;
        if variant == Variant::Svg {
            return Ok(bytes.clone());
        }
        let size = tree.size();
        let scale = 192.0 / size.width().max(size.height());
        let width = (size.width() * scale).round().max(1.0) as u32;
        let height = (size.height() * scale).round().max(1.0) as u32;
        let mut pixmap =
            tiny_skia::Pixmap::new(width, height).ok_or_else(|| eyre!("invalid SVG size"))?;
        resvg::render(
            &tree,
            tiny_skia::Transform::from_scale(scale, scale),
            &mut pixmap.as_mut(),
        );
        image::load_from_memory(&pixmap.encode_png()?)?
    } else {
        let format = image::guess_format(bytes)?;
        // Sent undecoded: browsers read ICO entries this decoder rejects,
        // such as PNG entries without an alpha channel.
        if variant == Variant::Ico && format == ImageFormat::Ico {
            return Ok(bytes.clone());
        }
        let image = image::load_from_memory_with_format(bytes, format)?;
        if variant == Variant::Touch
            && format == ImageFormat::Png
            && image.width() == 192
            && image.height() == 192
        {
            return Ok(bytes.clone());
        }
        if variant == Variant::Svg {
            let png = if format == ImageFormat::Png {
                bytes.clone()
            } else {
                encode_png(&image)?
            };
            let encoded = STANDARD.encode(png);
            let (width, height) = (image.width(), image.height());
            return Ok(format!(r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 {width} {height}"><image width="{width}" height="{height}" xlink:href="data:image/png;base64,{encoded}"/></svg>"#).into());
        }
        image
    };

    if variant == Variant::Touch {
        return encode_png(&DynamicImage::ImageRgba8(square(&image, 192)));
    }
    let frames = [16, 32, 48]
        .into_iter()
        .map(|size| IcoFrame::as_png(&square(&image, size), size, size, ExtendedColorType::Rgba8))
        .collect::<Result<Vec<_>, _>>()?;
    let mut output = Vec::new();
    IcoEncoder::new(&mut output).encode_images(&frames)?;
    Ok(output.into())
}

fn square(image: &DynamicImage, size: u32) -> RgbaImage {
    let scaled = image
        .resize(size, size, imageops::FilterType::Lanczos3)
        .into_rgba8();
    let mut canvas = RgbaImage::new(size, size);
    let x = i64::from((size - scaled.width()) / 2);
    let y = i64::from((size - scaled.height()) / 2);
    imageops::overlay(&mut canvas, &scaled, x, y);
    canvas
}

fn encode_png(image: &DynamicImage) -> Result<Bytes> {
    let mut output = Cursor::new(Vec::new());
    image.write_to(&mut output, ImageFormat::Png)?;
    Ok(output.into_inner().into())
}

#[cfg(test)]
pub(crate) fn ico_with_rgb_png_entries() -> Bytes {
    let frames = [16, 32, 64].map(|size| {
        let mut png = Cursor::new(Vec::new());
        image::RgbImage::from_pixel(size, size, image::Rgb([0, 0, 255]))
            .write_to(&mut png, ImageFormat::Png)
            .unwrap();
        IcoFrame::with_encoded(png.into_inner(), size, size, ExtendedColorType::Rgb8).unwrap()
    });
    let mut output = Vec::new();
    IcoEncoder::new(&mut output).encode_images(&frames).unwrap();
    output.into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ico_the_decoder_rejects_is_still_the_ico_answer() {
        let ico = ico_with_rgb_png_entries();
        assert_eq!(convert(&ico, "image/x-icon", Variant::Ico).unwrap(), ico);
        for variant in [Variant::Touch, Variant::Svg] {
            let error = convert(&ico, "image/x-icon", variant).unwrap_err();
            assert!(error.to_string().contains("not in RGBA format"), "{error}");
        }
    }

    #[test]
    fn bundled_default_ico_supplies_every_variant() {
        let ico = Bytes::from_static(include_bytes!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../frontend/public/favicon.ico"
        )));
        assert_eq!(convert(&ico, "image/x-icon", Variant::Ico).unwrap(), ico);
        let touch = convert(&ico, "image/x-icon", Variant::Touch).unwrap();
        let touch = image::load_from_memory(&touch).unwrap();
        assert_eq!((touch.width(), touch.height()), (192, 192));
        let svg = convert(&ico, "image/x-icon", Variant::Svg).unwrap();
        assert!(svg.starts_with(b"<svg "));
    }

    #[test]
    fn native_svg_and_ico_are_reused_and_can_supply_the_other_formats() {
        let svg = Bytes::from_static(br#"<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10" fill="red"/></svg>"#);
        assert_eq!(convert(&svg, "image/svg+xml", Variant::Svg).unwrap(), svg);
        let ico = convert(&svg, "image/svg+xml", Variant::Ico).unwrap();
        assert_eq!(convert(&ico, "image/x-icon", Variant::Ico).unwrap(), ico);
        let touch = convert(&ico, "image/x-icon", Variant::Touch).unwrap();
        let pixels = image::load_from_memory(&touch).unwrap().into_rgba8();
        assert_eq!((pixels.width(), pixels.height()), (192, 192));
        assert_eq!(pixels.get_pixel(96, 96).0, [255, 0, 0, 255]);
        assert_eq!(pixels.get_pixel(0, 0)[3], 0);
    }
}
