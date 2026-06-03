use std::fs;
use std::path::Path;

use crate::parser::binary_reader::BinaryReader;
use crate::parser::header::parse_header;
use crate::parser::layers::{LayerRgbaImage, export_layer_rgba_from_layer_and_mask_info};
use crate::parser::{ParseError, ParseErrorCode};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LayerImageExport {
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
    pub png_bytes: Vec<u8>,
}

pub fn export_psb_layer_image_file(
    path: impl AsRef<Path>,
    layer_id: &str,
) -> Result<LayerImageExport, ParseError> {
    let rgba_image = export_psb_layer_rgba_file(path, layer_id)?;
    let png_bytes = encode_rgba_png(&rgba_image)?;

    Ok(LayerImageExport {
        name: rgba_image.name,
        width: rgba_image.width,
        height: rgba_image.height,
        rgba: rgba_image.rgba,
        png_bytes,
    })
}

pub fn export_psb_layer_rgba_file(
    path: impl AsRef<Path>,
    layer_id: &str,
) -> Result<LayerRgbaImage, ParseError> {
    let path = path.as_ref();

    if !path.exists() {
        return Err(ParseError::input_missing(path));
    }

    let metadata =
        fs::metadata(path).map_err(|source| ParseError::input_metadata_failed(path, source))?;
    if !metadata.is_file() {
        return Err(ParseError::input_not_file(path));
    }

    let file =
        fs::File::open(path).map_err(|source| ParseError::input_open_failed(path, source))?;
    let mut reader = BinaryReader::with_section(file, "Header")?;
    let header = parse_header(&mut reader)?;

    skip_length_prefixed_section_u32(&mut reader, "ColorModeData")?;
    skip_length_prefixed_section_u32(&mut reader, "ImageResources")?;
    reader.set_section("LayerAndMaskInfo");
    let layer_and_mask_length = if header.document.format == "PSB" {
        reader.read_u64()?
    } else {
        u64::from(reader.read_u32()?)
    };
    let mut section = reader.section_reader("LayerAndMaskInfo", layer_and_mask_length)?;

    export_layer_rgba_from_layer_and_mask_info(&mut section, &header.document, layer_id)
}

fn skip_length_prefixed_section_u32<R: std::io::Read + std::io::Seek>(
    reader: &mut BinaryReader<R>,
    section_name: &str,
) -> Result<(), ParseError> {
    reader.set_section(section_name);
    let length = u64::from(reader.read_u32()?);
    let mut section = reader.section_reader(section_name, length)?;
    section.skip_to_end()
}

fn encode_rgba_png(image: &LayerRgbaImage) -> Result<Vec<u8>, ParseError> {
    let mut png_bytes = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut png_bytes, image.width, image.height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().map_err(|source| {
            ParseError::new(
                ParseErrorCode::LayerImageEncodingFailed,
                "LayerImage",
                0,
                format!("Failed to write PNG header: {source}"),
            )
        })?;
        writer.write_image_data(&image.rgba).map_err(|source| {
            ParseError::new(
                ParseErrorCode::LayerImageEncodingFailed,
                "LayerImage",
                0,
                format!("Failed to write PNG image data: {source}"),
            )
        })?;
    }

    Ok(png_bytes)
}

#[cfg(test)]
mod tests {
    use std::env;
    use std::time::{SystemTime, UNIX_EPOCH};

    use super::*;

    #[test]
    fn encodes_rgba_layer_export_as_png() {
        let path = temp_fixture_path("psb-forge-layer-image");
        fs::write(&path, psb_with_raw_rgba_layer("42", "Hero")).expect("fixture should write");

        let exported =
            export_psb_layer_image_file(&path, "42").expect("raw RGBA layer should export");

        assert_eq!("Hero", exported.name);
        assert_eq!(2, exported.width);
        assert_eq!(2, exported.height);
        assert_eq!(
            vec![
                255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 255, 255, 255, 255
            ],
            exported.rgba
        );
        assert_eq!(&[0x89, b'P', b'N', b'G'], &exported.png_bytes[..4]);

        let _ = fs::remove_file(path);
    }

    #[test]
    fn returns_structured_error_for_unsupported_non_raster_layer() {
        let path = temp_fixture_path("psb-forge-layer-image-unsupported");
        fs::write(&path, psb_with_empty_layer("77", "Folder")).expect("fixture should write");

        let error = export_psb_layer_image_file(&path, "77")
            .expect_err("empty layer should not export as raster image");

        assert_eq!("LAYER_IMAGE_UNSUPPORTED", error.code);
        assert_eq!("LayerAndMaskInfo", error.section);

        let _ = fs::remove_file(path);
    }

    #[test]
    fn exports_visible_group_children_as_basic_alpha_composite() {
        let path = temp_fixture_path("psb-forge-layer-image-group");
        fs::write(
            &path,
            psb_with_layers(
                vec![
                    group_boundary_layer_record("10", "</Layer group>"),
                    layer_record_at(
                        "11",
                        "Top",
                        1,
                        0,
                        2,
                        2,
                        vec![
                            (0, raw_channel(vec![255, 255, 255, 255])),
                            (1, raw_channel(vec![0, 0, 0, 0])),
                            (2, raw_channel(vec![0, 0, 0, 0])),
                            (-1, raw_channel(vec![255, 255, 255, 255])),
                        ],
                    ),
                    layer_record_at(
                        "12",
                        "Bottom",
                        0,
                        0,
                        2,
                        2,
                        vec![
                            (0, raw_channel(vec![0, 0, 0, 0])),
                            (1, raw_channel(vec![0, 0, 0, 0])),
                            (2, raw_channel(vec![255, 255, 255, 255])),
                            (-1, raw_channel(vec![255, 255, 255, 255])),
                        ],
                    ),
                    group_start_layer_record("13", "Group"),
                ],
                3,
                2,
            ),
        )
        .expect("fixture should write");

        let exported = export_psb_layer_image_file(&path, "13").expect("group layer should export");

        assert_eq!("Group", exported.name);
        assert_eq!(3, exported.width);
        assert_eq!(2, exported.height);
        assert_eq!(
            vec![
                0, 0, 255, 255, 255, 0, 0, 255, 255, 0, 0, 255, 0, 0, 255, 255, 255, 0, 0, 255,
                255, 0, 0, 255
            ],
            exported.rgba
        );
        assert_eq!(&[0x89, b'P', b'N', b'G'], &exported.png_bytes[..4]);

        let _ = fs::remove_file(path);
    }

    fn temp_fixture_path(prefix: &str) -> std::path::PathBuf {
        env::temp_dir().join(format!(
            "{}-{}-{}.psb",
            prefix,
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system time should be after epoch")
                .as_nanos()
        ))
    }

    fn psb_with_raw_rgba_layer(id: &str, name: &str) -> Vec<u8> {
        psb_with_layer(layer_record(
            id,
            name,
            2,
            2,
            vec![
                (0, raw_channel(vec![255, 0, 0, 255])),
                (1, raw_channel(vec![0, 255, 0, 255])),
                (2, raw_channel(vec![0, 0, 255, 255])),
                (-1, raw_channel(vec![255, 128, 0, 255])),
            ],
        ))
    }

    fn psb_with_empty_layer(id: &str, name: &str) -> Vec<u8> {
        psb_with_layer(layer_record(id, name, 2, 2, Vec::new()))
    }

    fn psb_with_layer(layer_record: Vec<u8>) -> Vec<u8> {
        psb_with_layers(vec![layer_record], 2, 2)
    }

    fn psb_with_layers(layer_records: Vec<Vec<u8>>, width: u32, height: u32) -> Vec<u8> {
        let mut layer_info = Vec::new();
        layer_info.extend_from_slice(&(layer_records.len() as i16).to_be_bytes());
        let mut channel_data_blocks = Vec::new();

        for mut layer_record in layer_records {
            let marker_position = layer_record_position_marker(&layer_record);
            let channel_data = layer_record.split_off(marker_position + 4);
            layer_record.truncate(marker_position);
            layer_info.extend_from_slice(&layer_record);
            channel_data_blocks.extend_from_slice(&channel_data);
        }

        layer_info.extend_from_slice(&channel_data_blocks);

        let mut layer_and_mask = Vec::new();
        layer_and_mask.extend_from_slice(&(layer_info.len() as u64).to_be_bytes());
        layer_and_mask.extend_from_slice(&layer_info);

        let mut psb = Vec::new();
        psb.extend_from_slice(b"8BPS");
        psb.extend_from_slice(&2_u16.to_be_bytes());
        psb.extend_from_slice(&[0; 6]);
        psb.extend_from_slice(&4_u16.to_be_bytes());
        psb.extend_from_slice(&height.to_be_bytes());
        psb.extend_from_slice(&width.to_be_bytes());
        psb.extend_from_slice(&8_u16.to_be_bytes());
        psb.extend_from_slice(&3_u16.to_be_bytes());
        psb.extend_from_slice(&0_u32.to_be_bytes());
        psb.extend_from_slice(&0_u32.to_be_bytes());
        psb.extend_from_slice(&(layer_and_mask.len() as u64).to_be_bytes());
        psb.extend_from_slice(&layer_and_mask);
        psb
    }

    fn layer_record(
        id: &str,
        name: &str,
        width: i32,
        height: i32,
        channels: Vec<(i16, Vec<u8>)>,
    ) -> Vec<u8> {
        layer_record_at(id, name, 0, 0, width, height, channels)
    }

    fn layer_record_at(
        id: &str,
        name: &str,
        left: i32,
        top: i32,
        width: i32,
        height: i32,
        channels: Vec<(i16, Vec<u8>)>,
    ) -> Vec<u8> {
        let mut record = Vec::new();
        record.extend_from_slice(&top.to_be_bytes());
        record.extend_from_slice(&left.to_be_bytes());
        record.extend_from_slice(&(top + height).to_be_bytes());
        record.extend_from_slice(&(left + width).to_be_bytes());
        record.extend_from_slice(&(channels.len() as u16).to_be_bytes());
        for (channel_id, channel_data) in &channels {
            record.extend_from_slice(&channel_id.to_be_bytes());
            record.extend_from_slice(&(channel_data.len() as u64).to_be_bytes());
        }
        record.extend_from_slice(b"8BIM");
        record.extend_from_slice(b"norm");
        record.push(255);
        record.push(0);
        record.push(0);
        record.push(0);
        let extra_data = layer_extra_data(id, name);
        record.extend_from_slice(&(extra_data.len() as u32).to_be_bytes());
        record.extend_from_slice(&extra_data);
        record.extend_from_slice(b"DATA");
        for (_, channel_data) in channels {
            record.extend_from_slice(&channel_data);
        }
        record
    }

    fn group_start_layer_record(id: &str, name: &str) -> Vec<u8> {
        group_layer_record(id, name, 1)
    }

    fn group_boundary_layer_record(id: &str, name: &str) -> Vec<u8> {
        group_layer_record(id, name, 3)
    }

    fn group_layer_record(id: &str, name: &str, divider_type: u32) -> Vec<u8> {
        let mut record = Vec::new();
        record.extend_from_slice(&0_i32.to_be_bytes());
        record.extend_from_slice(&0_i32.to_be_bytes());
        record.extend_from_slice(&0_i32.to_be_bytes());
        record.extend_from_slice(&0_i32.to_be_bytes());
        record.extend_from_slice(&0_u16.to_be_bytes());
        record.extend_from_slice(b"8BIM");
        record.extend_from_slice(b"norm");
        record.push(255);
        record.push(0);
        record.push(0);
        record.push(0);
        let extra_data = layer_extra_data_with_section_divider(id, name, divider_type);
        record.extend_from_slice(&(extra_data.len() as u32).to_be_bytes());
        record.extend_from_slice(&extra_data);
        record.extend_from_slice(b"DATA");
        record
    }

    fn layer_record_position_marker(record: &[u8]) -> usize {
        record
            .windows(4)
            .position(|bytes| bytes == b"DATA")
            .expect("record should contain channel data marker")
    }

    fn raw_channel(bytes: Vec<u8>) -> Vec<u8> {
        let mut channel = Vec::new();
        channel.extend_from_slice(&0_u16.to_be_bytes());
        channel.extend_from_slice(&bytes);
        channel
    }

    fn layer_extra_data(id: &str, name: &str) -> Vec<u8> {
        let mut extra = layer_extra_data_without_additional_blocks(name);
        append_layer_id(&mut extra, id.parse::<u32>().expect("test id should parse"));
        extra
    }

    fn layer_extra_data_with_section_divider(id: &str, name: &str, divider_type: u32) -> Vec<u8> {
        let mut extra = layer_extra_data_without_additional_blocks(name);
        append_layer_id(&mut extra, id.parse::<u32>().expect("test id should parse"));
        append_section_divider(&mut extra, divider_type);
        extra
    }

    fn layer_extra_data_without_additional_blocks(name: &str) -> Vec<u8> {
        let mut extra = Vec::new();
        extra.extend_from_slice(&0_u32.to_be_bytes());
        extra.extend_from_slice(&0_u32.to_be_bytes());
        append_pascal_name(&mut extra, name);
        extra
    }

    fn append_pascal_name(extra: &mut Vec<u8>, name: &str) {
        extra.push(name.len() as u8);
        extra.extend_from_slice(name.as_bytes());
        while extra.len() % 4 != 0 {
            extra.push(0);
        }
    }

    fn append_layer_id(extra: &mut Vec<u8>, id: u32) {
        extra.extend_from_slice(b"8BIM");
        extra.extend_from_slice(b"lyid");
        extra.extend_from_slice(&4_u32.to_be_bytes());
        extra.extend_from_slice(&id.to_be_bytes());
    }

    fn append_section_divider(extra: &mut Vec<u8>, divider_type: u32) {
        extra.extend_from_slice(b"8BIM");
        extra.extend_from_slice(b"lsct");
        extra.extend_from_slice(&12_u32.to_be_bytes());
        extra.extend_from_slice(&divider_type.to_be_bytes());
        extra.extend_from_slice(b"8BIM");
        extra.extend_from_slice(b"norm");
    }
}
