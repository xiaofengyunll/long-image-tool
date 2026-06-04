use base64::Engine;
use psb_forge::parser::{ParseErrorDto, ParseResult};
use serde::{Deserialize, Serialize};
use std::fs;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportPsbLayerImageInput {
    path: String,
    layer_id: String,
    format: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct ExportPsbLayerImageResult {
    name: String,
    mime_type: String,
    width: u32,
    height: u32,
    byte_length: usize,
    data_url: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveExportFileInput {
    path: String,
    base64: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct SaveExportFileResult {
    path: String,
    byte_length: usize,
}

async fn parse_psb_impl(input: String) -> Result<ParseResult, ParseErrorDto> {
    tauri::async_runtime::spawn_blocking(move || {
        psb_forge::tauri_commands::parse_psb_blocking(input)
    })
    .await
    .map_err(|error| ParseErrorDto {
        code: "PSB_PARSE_TASK_FAILED".to_string(),
        section: "Runtime".to_string(),
        offset: 0,
        message: format!("PSB parse task failed: {error}"),
    })?
}

#[tauri::command]
async fn parse_psb(input: String) -> Result<ParseResult, ParseErrorDto> {
    parse_psb_impl(input).await
}

async fn export_psb_layer_image_impl(
    input: ExportPsbLayerImageInput,
) -> Result<ExportPsbLayerImageResult, ParseErrorDto> {
    tauri::async_runtime::spawn_blocking(move || export_psb_layer_image_blocking(input))
        .await
        .map_err(|error| ParseErrorDto {
            code: "PSB_LAYER_IMAGE_EXPORT_TASK_FAILED".to_string(),
            section: "Runtime".to_string(),
            offset: 0,
            message: format!("PSB layer image export task failed: {error}"),
        })?
}

fn export_psb_layer_image_blocking(
    input: ExportPsbLayerImageInput,
) -> Result<ExportPsbLayerImageResult, ParseErrorDto> {
    let format = input.format.trim().to_ascii_lowercase();
    if format != "png" {
        return Err(ParseErrorDto {
            code: "LAYER_IMAGE_UNSUPPORTED".to_string(),
            section: "LayerImage".to_string(),
            offset: 0,
            message: format!(
                "Unsupported PSB layer image export format: {}",
                input.format
            ),
        });
    }

    let exported = psb_forge::layer_image::export_psb_layer_image_file(
        input.path.trim(),
        input.layer_id.trim(),
    )
    .map_err(ParseErrorDto::from)?;
    let byte_length = exported.png_bytes.len();
    let encoded = base64::engine::general_purpose::STANDARD.encode(&exported.png_bytes);

    Ok(ExportPsbLayerImageResult {
        name: exported.name,
        mime_type: "image/png".to_string(),
        width: exported.width,
        height: exported.height,
        byte_length,
        data_url: format!("data:image/png;base64,{encoded}"),
    })
}

#[tauri::command]
async fn export_psb_layer_image(
    input: ExportPsbLayerImageInput,
) -> Result<ExportPsbLayerImageResult, ParseErrorDto> {
    export_psb_layer_image_impl(input).await
}

async fn save_export_file_impl(
    input: SaveExportFileInput,
) -> Result<SaveExportFileResult, String> {
    tauri::async_runtime::spawn_blocking(move || save_export_file_blocking(input))
        .await
        .map_err(|error| format!("导出文件写入任务失败：{error}"))?
}

fn save_export_file_blocking(input: SaveExportFileInput) -> Result<SaveExportFileResult, String> {
    let path = input.path.trim();
    if path.is_empty() {
        return Err("请选择导出保存位置".to_string());
    }

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(input.base64.trim())
        .map_err(|error| format!("导出文件数据解码失败：{error}"))?;
    fs::write(path, &bytes).map_err(|error| format!("导出文件写入失败：{error}"))?;

    Ok(SaveExportFileResult {
        path: path.to_string(),
        byte_length: bytes.len(),
    })
}

#[tauri::command]
async fn save_export_file(input: SaveExportFileInput) -> Result<SaveExportFileResult, String> {
    save_export_file_impl(input).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            parse_psb,
            export_psb_layer_image,
            save_export_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn parse_psb_impl_maps_missing_file_to_parser_dto() {
        let error = tauri::async_runtime::block_on(parse_psb_impl(
            "fixtures/does-not-exist.psb".to_string(),
        ))
        .expect_err("missing input should be returned as a parse error DTO");

        assert_eq!("INPUT_FILE_MISSING", error.code);
        assert_eq!("Input", error.section);
        assert_eq!(0, error.offset);
        serde_json::to_string(&error).expect("DTO should serialize for Tauri IPC");
    }

    #[test]
    fn parse_psb_impl_returns_parse_result_from_fixture() {
        let fixture = small_psb_fixture();
        let path = env::temp_dir().join(format!(
            "long-image-tool-psb-command-fixture-{}-{}.psb",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system time should be after epoch")
                .as_nanos()
        ));
        fs::write(&path, &fixture).expect("fixture should be written");

        let result = tauri::async_runtime::block_on(parse_psb_impl(path.to_string_lossy().into()))
            .expect("fixture should parse through Tauri command wrapper");

        assert_eq!(1, result.version);
        assert_eq!(path.to_string_lossy(), result.source.path);
        assert_eq!(fixture.len() as u64, result.source.file_size);
        assert_eq!("PSB", result.document.format);
        assert_eq!(640, result.document.width);
        assert_eq!(480, result.document.height);
        assert_eq!(8, result.document.depth);
        assert_eq!("RGB", result.document.color_mode);
        assert!(result.layers.is_empty());
        assert!(result.warnings.is_empty());
        assert!(result.errors.is_empty());

        let _ = fs::remove_file(path);
    }

    #[test]
    fn export_psb_layer_image_impl_returns_png_data_url_from_fixture() {
        let fixture = psb_with_raw_rgba_layer("42", "Hero");
        let path = env::temp_dir().join(format!(
            "long-image-tool-psb-layer-image-command-fixture-{}-{}.psb",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system time should be after epoch")
                .as_nanos()
        ));
        fs::write(&path, &fixture).expect("fixture should be written");

        let result =
            tauri::async_runtime::block_on(export_psb_layer_image_impl(ExportPsbLayerImageInput {
                path: path.to_string_lossy().into_owned(),
                layer_id: "42".to_string(),
                format: "png".to_string(),
            }))
            .expect("fixture layer should export through Tauri command wrapper");

        assert_eq!("Hero", result.name);
        assert_eq!("image/png", result.mime_type);
        assert_eq!(2, result.width);
        assert_eq!(2, result.height);
        assert!(result.byte_length > 8);
        assert!(result.data_url.starts_with("data:image/png;base64,"));

        let _ = fs::remove_file(path);
    }

    #[test]
    fn export_psb_layer_image_impl_rejects_unsupported_format() {
        let error =
            tauri::async_runtime::block_on(export_psb_layer_image_impl(ExportPsbLayerImageInput {
                path: "fixture.psb".to_string(),
                layer_id: "1".to_string(),
                format: "webp".to_string(),
            }))
            .expect_err("unsupported format should map to DTO");

        assert_eq!("LAYER_IMAGE_UNSUPPORTED", error.code);
        assert_eq!("LayerImage", error.section);
        assert_eq!(0, error.offset);
    }

    #[test]
    fn export_psb_layer_image_impl_maps_missing_layer_to_dto() {
        let fixture = psb_with_raw_rgba_layer("42", "Hero");
        let path = env::temp_dir().join(format!(
            "long-image-tool-psb-layer-image-missing-command-fixture-{}-{}.psb",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system time should be after epoch")
                .as_nanos()
        ));
        fs::write(&path, &fixture).expect("fixture should be written");

        let error =
            tauri::async_runtime::block_on(export_psb_layer_image_impl(ExportPsbLayerImageInput {
                path: path.to_string_lossy().into_owned(),
                layer_id: "99".to_string(),
                format: "png".to_string(),
            }))
            .expect_err("missing layer should map to DTO");

        assert_eq!("LAYER_NOT_FOUND", error.code);
        assert_eq!("LayerAndMaskInfo", error.section);
        assert!(error.message.contains("Layer not found: 99"));
        serde_json::to_string(&error).expect("DTO should serialize for Tauri IPC");

        let _ = fs::remove_file(path);
    }

    #[test]
    fn save_export_file_impl_writes_base64_bytes_to_selected_path() {
        let path = env::temp_dir().join(format!(
            "long-image-tool-export-command-fixture-{}-{}.png",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system time should be after epoch")
                .as_nanos()
        ));

        let result =
            tauri::async_runtime::block_on(save_export_file_impl(SaveExportFileInput {
                path: path.to_string_lossy().into_owned(),
                base64: "aW1hZ2U=".to_string(),
            }))
            .expect("export bytes should be written");

        assert_eq!(path.to_string_lossy(), result.path);
        assert_eq!(5, result.byte_length);
        assert_eq!(b"image", fs::read(&path).expect("export file should exist").as_slice());

        let _ = fs::remove_file(path);
    }

    fn small_psb_fixture() -> Vec<u8> {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"8BPS");
        bytes.extend_from_slice(&2_u16.to_be_bytes());
        bytes.extend_from_slice(&[0; 6]);
        bytes.extend_from_slice(&3_u16.to_be_bytes());
        bytes.extend_from_slice(&480_u32.to_be_bytes());
        bytes.extend_from_slice(&640_u32.to_be_bytes());
        bytes.extend_from_slice(&8_u16.to_be_bytes());
        bytes.extend_from_slice(&3_u16.to_be_bytes());
        bytes.extend_from_slice(&2_u32.to_be_bytes());
        bytes.extend_from_slice(&[0xaa, 0xbb]);
        bytes.extend_from_slice(&3_u32.to_be_bytes());
        bytes.extend_from_slice(&[0x10, 0x11, 0x12]);
        bytes.extend_from_slice(&8_u64.to_be_bytes());
        bytes.extend_from_slice(&0_u64.to_be_bytes());
        bytes.extend_from_slice(&[0x30, 0x31]);
        bytes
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

    fn psb_with_layer(mut layer_record: Vec<u8>) -> Vec<u8> {
        let marker_position = layer_record_position_marker(&layer_record);
        let channel_data = layer_record.split_off(marker_position + 4);
        layer_record.truncate(marker_position);
        let mut layer_info = Vec::new();
        layer_info.extend_from_slice(&1_i16.to_be_bytes());
        layer_info.extend_from_slice(&layer_record);
        layer_info.extend_from_slice(&channel_data);

        let mut layer_and_mask = Vec::new();
        layer_and_mask.extend_from_slice(&(layer_info.len() as u64).to_be_bytes());
        layer_and_mask.extend_from_slice(&layer_info);

        let mut psb = Vec::new();
        psb.extend_from_slice(b"8BPS");
        psb.extend_from_slice(&2_u16.to_be_bytes());
        psb.extend_from_slice(&[0; 6]);
        psb.extend_from_slice(&4_u16.to_be_bytes());
        psb.extend_from_slice(&2_u32.to_be_bytes());
        psb.extend_from_slice(&2_u32.to_be_bytes());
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
        let mut record = Vec::new();
        record.extend_from_slice(&0_i32.to_be_bytes());
        record.extend_from_slice(&0_i32.to_be_bytes());
        record.extend_from_slice(&height.to_be_bytes());
        record.extend_from_slice(&width.to_be_bytes());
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
        let mut extra = Vec::new();
        extra.extend_from_slice(&0_u32.to_be_bytes());
        extra.extend_from_slice(&0_u32.to_be_bytes());
        append_pascal_name(&mut extra, name);
        append_layer_id(&mut extra, id.parse::<u32>().expect("test id should parse"));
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
}
