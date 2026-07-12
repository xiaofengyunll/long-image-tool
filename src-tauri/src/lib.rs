use base64::Engine;
use psb_forge::parser::{ParseErrorDto, ParseResult};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{Read, Take};
use std::path::{Path, PathBuf};
use tauri_plugin_dialog::DialogExt;

const MAX_FONT_FILE_BYTES: u64 = 32 * 1024 * 1024;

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

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SelectExportSavePathInput {
    default_file_name: String,
    filter_name: String,
    extensions: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SelectImportFilesInput {
    slot: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct SelectedImportFilesResult {
    files: Vec<SelectedImportFile>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct SelectedImportFile {
    file_name: String,
    mime_type: String,
    relative_path: String,
    base64: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct ReadFontFileResult {
    file_name: String,
    base64: String,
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

async fn save_export_file_impl(input: SaveExportFileInput) -> Result<SaveExportFileResult, String> {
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

#[tauri::command]
async fn select_export_save_path(
    app: tauri::AppHandle,
    input: SelectExportSavePathInput,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file_name = input.default_file_name.trim();
        let filter_name = input.filter_name.trim();
        let extensions: Vec<&str> = input
            .extensions
            .iter()
            .map(|extension| extension.trim())
            .filter(|extension| !extension.is_empty())
            .collect();

        let mut dialog = app.dialog().file();
        if !file_name.is_empty() {
            dialog = dialog.set_file_name(file_name);
        }
        if !filter_name.is_empty() && !extensions.is_empty() {
            dialog = dialog.add_filter(filter_name, &extensions);
        }

        let Some(selected) = dialog.blocking_save_file() else {
            return Ok(None);
        };
        let path = selected
            .into_path()
            .map_err(|error| format!("导出保存路径无效：{error}"))?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|error| format!("导出保存位置选择任务失败：{error}"))?
}

#[tauri::command]
async fn select_psb_file(app: tauri::AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let selected = app
            .dialog()
            .file()
            .add_filter("Photoshop Document", &["psb", "psd"])
            .blocking_pick_file();
        let Some(selected) = selected else {
            return Ok(None);
        };
        let path = selected
            .into_path()
            .map_err(|error| format!("PSB/PSD 文件路径无效：{error}"))?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|error| format!("PSB/PSD 文件选择任务失败：{error}"))?
}

#[tauri::command]
async fn select_import_files(
    app: tauri::AppHandle,
    input: SelectImportFilesInput,
) -> Result<Option<SelectedImportFilesResult>, String> {
    tauri::async_runtime::spawn_blocking(move || select_import_files_blocking(app, input))
        .await
        .map_err(|error| format!("导入文件选择任务失败：{error}"))?
}

fn select_import_files_blocking(
    app: tauri::AppHandle,
    input: SelectImportFilesInput,
) -> Result<Option<SelectedImportFilesResult>, String> {
    match input.slot.as_str() {
        "assetsFolder" => {
            let Some(selected) = app.dialog().file().blocking_pick_folder() else {
                return Ok(None);
            };
            let path = selected
                .into_path()
                .map_err(|error| format!("素材文件夹路径无效：{error}"))?;
            collect_import_folder_files(&path).map(|files| Some(SelectedImportFilesResult { files }))
        }
        "header" | "footer" => {
            let selected = app
                .dialog()
                .file()
                .add_filter(
                    "Image File",
                    &["jpg", "jpeg", "png", "webp", "gif", "bmp", "avif"],
                )
                .blocking_pick_file();
            read_optional_selected_import_file(selected, "模板图片")
        }
        "assetsArchive" => {
            let selected = app
                .dialog()
                .file()
                .add_filter("Archive File", &["zip", "tar", "gz", "tgz", "rar", "7z"])
                .blocking_pick_file();
            read_optional_selected_import_file(selected, "素材压缩包")
        }
        "config" => {
            let selected = app
                .dialog()
                .file()
                .add_filter("JSON Config", &["json"])
                .blocking_pick_file();
            read_optional_selected_import_file(selected, "历史配置")
        }
        _ => Err("未知导入入口".to_string()),
    }
}

fn read_optional_selected_import_file(
    selected: Option<tauri_plugin_dialog::FilePath>,
    label: &str,
) -> Result<Option<SelectedImportFilesResult>, String> {
    let Some(selected) = selected else {
        return Ok(None);
    };
    let path = selected
        .into_path()
        .map_err(|error| format!("{label}路径无效：{error}"))?;
    let file = read_selected_import_file(&path, None)?;
    Ok(Some(SelectedImportFilesResult { files: vec![file] }))
}

fn collect_import_folder_files(root: &Path) -> Result<Vec<SelectedImportFile>, String> {
    let root = root
        .canonicalize()
        .map_err(|error| format!("素材文件夹路径无效：{error}"))?;
    let metadata = fs::metadata(&root).map_err(|error| format!("素材文件夹读取失败：{error}"))?;
    if !metadata.is_dir() {
        return Err("所选路径不是素材文件夹".to_string());
    }

    let root_name = root
        .file_name()
        .and_then(|file_name| file_name.to_str())
        .filter(|file_name| !file_name.is_empty())
        .ok_or_else(|| "无法读取素材文件夹名称".to_string())?
        .to_string();
    let mut paths = Vec::new();
    collect_regular_files(&root, &mut paths)?;
    paths.sort();

    paths
        .into_iter()
        .map(|path| {
            let relative_path = format_folder_relative_path(&root, &root_name, &path)?;
            read_selected_import_file(&path, Some(relative_path))
        })
        .collect()
}

fn collect_regular_files(directory: &Path, files: &mut Vec<PathBuf>) -> Result<(), String> {
    for entry in fs::read_dir(directory).map_err(|error| format!("素材文件夹读取失败：{error}"))? {
        let entry = entry.map_err(|error| format!("素材文件夹读取失败：{error}"))?;
        let file_type = entry
            .file_type()
            .map_err(|error| format!("素材文件夹条目读取失败：{error}"))?;
        if file_type.is_symlink() {
            continue;
        }
        if file_type.is_dir() {
            collect_regular_files(&entry.path(), files)?;
        } else if file_type.is_file() {
            files.push(entry.path());
        }
    }
    Ok(())
}

fn format_folder_relative_path(
    root: &Path,
    root_name: &str,
    file_path: &Path,
) -> Result<String, String> {
    let relative = file_path
        .strip_prefix(root)
        .map_err(|error| format!("素材文件相对路径无效：{error}"))?;
    let parts = std::iter::once(root_name.to_string())
        .chain(
            relative
                .components()
                .map(|component| component.as_os_str().to_string_lossy().into_owned()),
        )
        .collect::<Vec<_>>();
    Ok(parts.join("/"))
}

fn read_selected_import_file(
    path: &Path,
    relative_path: Option<String>,
) -> Result<SelectedImportFile, String> {
    let path = path
        .canonicalize()
        .map_err(|error| format!("导入文件路径无效：{error}"))?;
    let metadata = fs::metadata(&path).map_err(|error| format!("导入文件元数据读取失败：{error}"))?;
    if !metadata.is_file() {
        return Err("所选路径不是普通导入文件".to_string());
    }

    let file_name = path
        .file_name()
        .and_then(|file_name| file_name.to_str())
        .filter(|file_name| !file_name.is_empty())
        .ok_or_else(|| "无法读取导入文件名".to_string())?
        .to_string();
    let mut bytes = Vec::new();
    File::open(&path)
        .map_err(|error| format!("导入文件读取失败：{error}"))?
        .read_to_end(&mut bytes)
        .map_err(|error| format!("导入文件读取失败：{error}"))?;

    Ok(SelectedImportFile {
        file_name: file_name.clone(),
        mime_type: guess_import_mime_type(&path).to_string(),
        relative_path: relative_path.unwrap_or(file_name),
        base64: base64::engine::general_purpose::STANDARD.encode(bytes),
    })
}

fn guess_import_mime_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.to_ascii_lowercase())
        .as_deref()
    {
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("bmp") => "image/bmp",
        Some("avif") => "image/avif",
        Some("zip") => "application/zip",
        Some("json") => "application/json",
        _ => "application/octet-stream",
    }
}

#[tauri::command]
async fn select_font_file(app: tauri::AppHandle) -> Result<Option<ReadFontFileResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let selected = app
            .dialog()
            .file()
            .add_filter("Font File", &["ttf", "otf", "woff", "woff2"])
            .blocking_pick_file();
        let Some(selected) = selected else {
            return Ok(None);
        };
        let path = selected
            .into_path()
            .map_err(|error| format!("字体文件路径无效：{error}"))?;
        read_font_file_blocking(&path).map(Some)
    })
    .await
    .map_err(|error| format!("字体文件读取任务失败：{error}"))?
}

fn read_font_file_blocking(font_path: &Path) -> Result<ReadFontFileResult, String> {
    let font_path = font_path
        .canonicalize()
        .map_err(|error| format!("字体文件路径无效：{error}"))?;
    let metadata =
        fs::metadata(&font_path).map_err(|error| format!("字体文件元数据读取失败：{error}"))?;
    if !metadata.is_file() {
        return Err("所选路径不是普通字体文件".to_string());
    }
    if metadata.len() == 0 {
        return Err("字体文件不能为空".to_string());
    }
    if metadata.len() > MAX_FONT_FILE_BYTES {
        return Err(format!(
            "字体文件过大，最大支持 {} MB",
            MAX_FONT_FILE_BYTES / 1024 / 1024
        ));
    }

    let extension = font_path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.to_ascii_lowercase())
        .ok_or_else(|| "仅支持 ttf、otf、woff 和 woff2 字体文件".to_string())?;
    if !matches!(extension.as_str(), "ttf" | "otf" | "woff" | "woff2") {
        return Err("仅支持 ttf、otf、woff 和 woff2 字体文件".to_string());
    }

    let file_name = font_path
        .file_name()
        .and_then(|file_name| file_name.to_str())
        .filter(|file_name| !file_name.is_empty())
        .ok_or_else(|| "无法读取字体文件名".to_string())?;
    let file = File::open(&font_path).map_err(|error| format!("字体文件读取失败：{error}"))?;
    let mut reader: Take<File> = file.take(MAX_FONT_FILE_BYTES + 1);
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    reader
        .read_to_end(&mut bytes)
        .map_err(|error| format!("字体文件读取失败：{error}"))?;
    if bytes.len() as u64 > MAX_FONT_FILE_BYTES {
        return Err(format!(
            "字体文件过大，最大支持 {} MB",
            MAX_FONT_FILE_BYTES / 1024 / 1024
        ));
    }
    if !has_supported_font_signature(&bytes) {
        return Err("字体文件内容无效或格式不受支持".to_string());
    }

    Ok(ReadFontFileResult {
        file_name: file_name.to_string(),
        base64: base64::engine::general_purpose::STANDARD.encode(bytes),
    })
}

fn has_supported_font_signature(bytes: &[u8]) -> bool {
    matches!(
        bytes.get(..4),
        Some([0x00, 0x01, 0x00, 0x00])
            | Some(b"OTTO")
            | Some(b"true")
            | Some(b"typ1")
            | Some(b"ttcf")
            | Some(b"wOFF")
            | Some(b"wOF2")
    )
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            parse_psb,
            export_psb_layer_image,
            save_export_file,
            select_export_save_path,
            select_psb_file,
            select_import_files,
            select_font_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;
    use std::path::PathBuf;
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
    fn read_selected_import_file_reads_base64_and_mime_type() {
        let path = env::temp_dir().join(format!(
            "long-image-tool-import-command-fixture-{}-{}.png",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system time should be after epoch")
                .as_nanos()
        ));
        fs::write(&path, [1_u8, 2, 3]).expect("fixture should be written");

        let result =
            read_selected_import_file(&path, None).expect("selected import file should be read");

        assert_eq!("png", path.extension().unwrap());
        assert_eq!(path.file_name().unwrap().to_string_lossy(), result.file_name);
        assert_eq!("image/png", result.mime_type);
        assert_eq!(result.file_name, result.relative_path);
        assert_eq!("AQID", result.base64);

        let _ = fs::remove_file(path);
    }

    #[test]
    fn collect_import_folder_files_preserves_browser_like_relative_paths() {
        let root = env::temp_dir().join(format!(
            "long-image-tool-import-folder-fixture-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system time should be after epoch")
                .as_nanos()
        ));
        let module_dir = root.join("module-a");
        fs::create_dir_all(&module_dir).expect("fixture directory should be created");
        fs::write(module_dir.join("b.jpg"), [2_u8]).expect("fixture image should be written");
        fs::write(module_dir.join("a.png"), [1_u8]).expect("fixture image should be written");

        let result = collect_import_folder_files(&root).expect("folder files should be collected");
        let root_name = root.file_name().unwrap().to_string_lossy();

        assert_eq!(
            vec![
                format!("{root_name}/module-a/a.png"),
                format!("{root_name}/module-a/b.jpg")
            ],
            result
                .iter()
                .map(|file| file.relative_path.clone())
                .collect::<Vec<_>>()
        );
        assert_eq!(vec!["a.png", "b.jpg"], result.iter().map(|file| file.file_name.as_str()).collect::<Vec<_>>());

        let _ = fs::remove_dir_all(root);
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

        let result = tauri::async_runtime::block_on(save_export_file_impl(SaveExportFileInput {
            path: path.to_string_lossy().into_owned(),
            base64: "aW1hZ2U=".to_string(),
        }))
        .expect("export bytes should be written");

        assert_eq!(path.to_string_lossy(), result.path);
        assert_eq!(5, result.byte_length);
        assert_eq!(
            b"image",
            fs::read(&path)
                .expect("export file should exist")
                .as_slice()
        );

        let _ = fs::remove_file(path);
    }

    #[test]
    fn read_font_file_impl_reads_supported_font_bytes() {
        let path = env::temp_dir().join(format!(
            "long-image-tool-font-command-fixture-{}-{}.woff2",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system time should be after epoch")
                .as_nanos()
        ));
        fs::write(&path, b"wOF2font-data").expect("fixture should be written");

        let result = read_font_file_blocking(&path).expect("supported font should be read");

        assert_eq!(
            path.file_name()
                .and_then(|file_name| file_name.to_str())
                .unwrap(),
            result.file_name
        );
        assert_eq!("d09GMmZvbnQtZGF0YQ==", result.base64);

        let _ = fs::remove_file(path);
    }

    #[test]
    fn read_font_file_impl_rejects_unsupported_extension_before_reading() {
        let path = env::temp_dir().join(format!(
            "long-image-tool-font-command-fixture-{}-{}.txt",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system time should be after epoch")
                .as_nanos()
        ));
        fs::write(&path, b"wOF2font-data").expect("fixture should be written");

        let error =
            read_font_file_blocking(&path).expect_err("unsupported extension should be rejected");

        assert_eq!("仅支持 ttf、otf、woff 和 woff2 字体文件", error);
        let _ = fs::remove_file(path);
    }

    #[test]
    fn read_font_file_impl_rejects_invalid_signature() {
        let path = font_fixture_path("ttf");
        fs::write(&path, b"not-a-real-font").expect("fixture should be written");

        let error =
            read_font_file_blocking(&path).expect_err("invalid font signature should be rejected");

        assert_eq!("字体文件内容无效或格式不受支持", error);
        let _ = fs::remove_file(path);
    }

    #[test]
    fn read_font_file_impl_rejects_directory_and_missing_path() {
        let directory = env::temp_dir();
        let directory_error =
            read_font_file_blocking(&directory).expect_err("directory should be rejected");
        assert_eq!("所选路径不是普通字体文件", directory_error);

        let missing = font_fixture_path("woff");
        let missing_error =
            read_font_file_blocking(&missing).expect_err("missing path should be rejected");
        assert!(missing_error.starts_with("字体文件路径无效："));
    }

    #[test]
    fn read_font_file_impl_rejects_oversized_file_before_reading() {
        let path = font_fixture_path("woff2");
        let file = File::create(&path).expect("fixture should be created");
        file.set_len(MAX_FONT_FILE_BYTES + 1)
            .expect("fixture size should be set");

        let error = read_font_file_blocking(&path).expect_err("oversized font should be rejected");

        assert_eq!("字体文件过大，最大支持 32 MB", error);
        let _ = fs::remove_file(path);
    }

    fn font_fixture_path(extension: &str) -> PathBuf {
        env::temp_dir().join(format!(
            "long-image-tool-font-command-fixture-{}-{}.{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system time should be after epoch")
                .as_nanos(),
            extension
        ))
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
