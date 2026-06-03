use std::io::{Read, Seek};

use super::binary_reader::SectionReader;
use super::{
    ColorValue, CornerRadius, DocumentInfo, LayerBounds, LayerColors, LayerNode, ParseError,
    ParseErrorCode, ParseWarning, ParseWarningCode, SectionDivider, ShapeInfo,
};

const BLEND_MODE_SIGNATURE_8BIM: u32 = 0x3842_494d;
const BLEND_MODE_SIGNATURE_8B64: u32 = 0x3842_3634;
const MAX_ADDITIONAL_INFO_PARSE_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq)]
pub struct LayerAndMaskParseResult {
    pub layers: Vec<LayerNode>,
    pub warnings: Vec<ParseWarning>,
}

#[derive(Debug, Clone, PartialEq)]
struct ParsedLayerRecord {
    node: LayerNode,
    channels: Vec<ParsedLayerChannel>,
    warnings: Vec<ParseWarning>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ParsedLayerChannel {
    id: i16,
    length: u64,
    data_offset: u64,
}

#[derive(Debug, Clone, PartialEq)]
struct LayerExtraData {
    name: String,
    id: Option<u32>,
    section_divider: Option<SectionDivider>,
    colors: LayerColors,
    shape: ShapeInfo,
    warnings: Vec<ParseWarning>,
}

pub fn parse_layer_and_mask_info<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    document: &DocumentInfo,
) -> Result<LayerAndMaskParseResult, ParseError> {
    if section.remaining() == 0 {
        return Ok(LayerAndMaskParseResult {
            layers: Vec::new(),
            warnings: Vec::new(),
        });
    }

    let layer_info_length = read_section_length(section, document)?;
    if layer_info_length == 0 {
        section.skip_to_end()?;
        return Ok(LayerAndMaskParseResult {
            layers: Vec::new(),
            warnings: Vec::new(),
        });
    }

    let layer_info_end = checked_subsection_end(section, layer_info_length, "layer info")?;
    let raw_layer_count = read_i16_in_layer_info(section, layer_info_end)?;
    let layer_count = normalized_layer_count(raw_layer_count);

    let mut warnings = Vec::new();
    let mut records = Vec::with_capacity(layer_count as usize);
    for index in 0..layer_count {
        let record = read_layer_record(section, document, layer_info_end, index)?;
        warnings.extend(record.warnings.clone());
        records.push(record);
    }

    for record in &records {
        for channel in &record.channels {
            skip_exact_in_layer_info(section, layer_info_end, channel.length)?;
        }
    }

    skip_to_offset(section, layer_info_end)?;
    section.skip_to_end()?;
    let (layers, tree_warnings) =
        build_layer_tree(records.into_iter().map(|record| record.node).collect());
    warnings.extend(tree_warnings);

    Ok(LayerAndMaskParseResult { layers, warnings })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LayerRgbaImage {
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

pub fn export_layer_rgba_from_layer_and_mask_info<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    document: &DocumentInfo,
    layer_id: &str,
) -> Result<LayerRgbaImage, ParseError> {
    if document.depth != 8 || document.color_mode != "RGB" {
        return Err(ParseError::new(
            ParseErrorCode::LayerImageUnsupported,
            section.section(),
            section.offset(),
            format!(
                "Layer image export supports only 8-bit RGB documents, got {}-bit {}",
                document.depth, document.color_mode
            ),
        ));
    }

    if section.remaining() == 0 {
        return Err(layer_not_found_error(
            section.section(),
            section.offset(),
            layer_id,
        ));
    }

    let layer_info_length = read_section_length(section, document)?;
    if layer_info_length == 0 {
        return Err(layer_not_found_error(
            section.section(),
            section.offset(),
            layer_id,
        ));
    }

    let layer_info_end = checked_subsection_end(section, layer_info_length, "layer info")?;
    let raw_layer_count = read_i16_in_layer_info(section, layer_info_end)?;
    let layer_count = normalized_layer_count(raw_layer_count);
    let mut records = Vec::with_capacity(layer_count as usize);

    for index in 0..layer_count {
        records.push(read_layer_record(section, document, layer_info_end, index)?);
    }

    attach_channel_data_offsets(section, layer_info_end, &mut records)?;
    let selected_record = records
        .iter()
        .find(|record| record.node.id == layer_id)
        .ok_or_else(|| layer_not_found_error(section.section(), section.offset(), layer_id))?;

    if is_group_start(&selected_record.node) {
        let (layers, _tree_warnings) =
            build_layer_tree(records.iter().map(|record| record.node.clone()).collect());
        let selected_group = find_layer_node(&layers, layer_id)
            .ok_or_else(|| layer_not_found_error(section.section(), section.offset(), layer_id))?;

        return export_group_rgba(section, layer_info_end, document, selected_group, &records);
    }

    if selected_record.node.section_divider.is_some() || selected_record.channels.is_empty() {
        return Err(unsupported_layer_image_error(
            section.section(),
            section.offset(),
            format!(
                "Layer {} is not a supported raster layer",
                selected_record.node.id
            ),
        ));
    }

    export_record_rgba(section, layer_info_end, document, selected_record)
}

fn find_layer_node<'a>(layers: &'a [LayerNode], layer_id: &str) -> Option<&'a LayerNode> {
    for layer in layers {
        if layer.id == layer_id {
            return Some(layer);
        }

        if let Some(found) = find_layer_node(&layer.children, layer_id) {
            return Some(found);
        }
    }

    None
}

fn export_group_rgba<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    layer_info_end: u64,
    document: &DocumentInfo,
    group: &LayerNode,
    records: &[ParsedLayerRecord],
) -> Result<LayerRgbaImage, ParseError> {
    if !group.visible {
        return Err(unsupported_layer_image_error(
            section.section(),
            section.offset(),
            format!("Layer group {} is hidden", group.id),
        ));
    }

    let mut child_records = Vec::new();
    collect_visible_raster_child_records(group, records, &mut child_records);
    if child_records.is_empty() {
        return Err(unsupported_layer_image_error(
            section.section(),
            section.offset(),
            format!(
                "Layer group {} contains no supported visible raster layers",
                group.id
            ),
        ));
    }

    let bbox = group_composite_bounds(&child_records, section)?;
    let width = layer_dimension(bbox.right, bbox.left, "group width", section)?;
    let height = layer_dimension(bbox.bottom, bbox.top, "group height", section)?;
    let pixel_count = checked_pixel_count(width, height, section.section(), section.offset())?;
    let byte_count = pixel_count.checked_mul(4).ok_or_else(|| {
        ParseError::new(
            ParseErrorCode::IntegerOverflow,
            section.section(),
            section.offset(),
            "Integer overflow while allocating group image",
        )
    })?;
    let mut canvas = vec![0; byte_count];

    for record in child_records.iter().rev() {
        let image = export_record_rgba(section, layer_info_end, document, record)?;
        alpha_over_record(&mut canvas, width, &bbox, &image, &record.node, section)?;
    }

    Ok(LayerRgbaImage {
        name: group.name.clone(),
        width,
        height,
        rgba: canvas,
    })
}

fn collect_visible_raster_child_records<'a>(
    parent: &LayerNode,
    records: &'a [ParsedLayerRecord],
    output: &mut Vec<&'a ParsedLayerRecord>,
) {
    for child in &parent.children {
        if !child.visible {
            continue;
        }

        if is_group_start(child) {
            collect_visible_raster_child_records(child, records, output);
            continue;
        }

        if child.section_divider.is_some() {
            continue;
        }

        if let Some(record) = records
            .iter()
            .find(|record| record.node.id == child.id && !record.channels.is_empty())
        {
            output.push(record);
        }
    }
}

fn group_composite_bounds<R: Read + Seek>(
    records: &[&ParsedLayerRecord],
    section: &SectionReader<'_, R>,
) -> Result<LayerBounds, ParseError> {
    let mut bounds = records
        .iter()
        .map(|record| &record.node.bbox)
        .filter(|bbox| bbox.right > bbox.left && bbox.bottom > bbox.top);

    let Some(first) = bounds.next() else {
        return Err(unsupported_layer_image_error(
            section.section(),
            section.offset(),
            "Layer group supported children have empty bounds",
        ));
    };

    let mut merged = first.clone();
    for bbox in bounds {
        merged.top = merged.top.min(bbox.top);
        merged.left = merged.left.min(bbox.left);
        merged.bottom = merged.bottom.max(bbox.bottom);
        merged.right = merged.right.max(bbox.right);
    }

    Ok(merged)
}

fn alpha_over_record<R: Read + Seek>(
    canvas: &mut [u8],
    canvas_width: u32,
    canvas_bounds: &LayerBounds,
    image: &LayerRgbaImage,
    layer: &LayerNode,
    section: &SectionReader<'_, R>,
) -> Result<(), ParseError> {
    let offset_x = layer
        .bbox
        .left
        .checked_sub(canvas_bounds.left)
        .ok_or_else(|| {
            ParseError::new(
                ParseErrorCode::IntegerOverflow,
                section.section(),
                section.offset(),
                "Integer overflow while calculating layer x offset",
            )
        })?;
    let offset_y = layer
        .bbox
        .top
        .checked_sub(canvas_bounds.top)
        .ok_or_else(|| {
            ParseError::new(
                ParseErrorCode::IntegerOverflow,
                section.section(),
                section.offset(),
                "Integer overflow while calculating layer y offset",
            )
        })?;

    if offset_x < 0 || offset_y < 0 {
        return Err(ParseError::new(
            ParseErrorCode::InvalidLayerRecord,
            section.section(),
            section.offset(),
            format!("Layer {} is outside its group composite bounds", layer.id),
        ));
    }

    let destination_x = offset_x as u32;
    let destination_y = offset_y as u32;
    let opacity = f32::from(layer.opacity) / 255.0;

    for y in 0..image.height {
        for x in 0..image.width {
            let source_index = ((y * image.width + x) * 4) as usize;
            let target_index =
                (((destination_y + y) * canvas_width + destination_x + x) * 4) as usize;
            alpha_over_pixel(
                &mut canvas[target_index..target_index + 4],
                &image.rgba[source_index..source_index + 4],
                opacity,
            );
        }
    }

    Ok(())
}

fn alpha_over_pixel(destination: &mut [u8], source: &[u8], opacity: f32) {
    let source_alpha = (f32::from(source[3]) / 255.0) * opacity;
    if source_alpha <= 0.0 {
        return;
    }

    let destination_alpha = f32::from(destination[3]) / 255.0;
    let output_alpha = source_alpha + destination_alpha * (1.0 - source_alpha);
    if output_alpha <= 0.0 {
        destination.copy_from_slice(&[0, 0, 0, 0]);
        return;
    }

    for channel in 0..3 {
        let source_channel = f32::from(source[channel]) / 255.0;
        let destination_channel = f32::from(destination[channel]) / 255.0;
        let output_channel = (source_channel * source_alpha
            + destination_channel * destination_alpha * (1.0 - source_alpha))
            / output_alpha;
        destination[channel] = (output_channel * 255.0).round().clamp(0.0, 255.0) as u8;
    }
    destination[3] = (output_alpha * 255.0).round().clamp(0.0, 255.0) as u8;
}

fn attach_channel_data_offsets<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    layer_info_end: u64,
    records: &mut [ParsedLayerRecord],
) -> Result<(), ParseError> {
    let mut data_offset = section.offset();

    for record in records {
        for channel in &mut record.channels {
            ensure_subsection_remaining(
                section,
                layer_info_end,
                data_offset.saturating_sub(section.offset()) + channel.length,
                "locating layer channel data",
            )?;
            channel.data_offset = data_offset;
            data_offset = data_offset.checked_add(channel.length).ok_or_else(|| {
                ParseError::new(
                    ParseErrorCode::IntegerOverflow,
                    section.section(),
                    channel.data_offset,
                    "Integer overflow while calculating channel data offset",
                )
            })?;
        }
    }

    Ok(())
}

fn export_record_rgba<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    layer_info_end: u64,
    document: &DocumentInfo,
    record: &ParsedLayerRecord,
) -> Result<LayerRgbaImage, ParseError> {
    let width = layer_dimension(
        record.node.bbox.right,
        record.node.bbox.left,
        "width",
        section,
    )?;
    let height = layer_dimension(
        record.node.bbox.bottom,
        record.node.bbox.top,
        "height",
        section,
    )?;
    let pixel_count = checked_pixel_count(width, height, section.section(), section.offset())?;
    let red = read_required_channel(section, layer_info_end, document, record, 0, width, height)?;
    let green = read_required_channel(section, layer_info_end, document, record, 1, width, height)?;
    let blue = read_required_channel(section, layer_info_end, document, record, 2, width, height)?;
    let alpha =
        read_optional_channel(section, layer_info_end, document, record, -1, width, height)?
            .unwrap_or_else(|| vec![255; pixel_count]);
    let mut rgba = Vec::with_capacity(pixel_count.checked_mul(4).ok_or_else(|| {
        ParseError::new(
            ParseErrorCode::IntegerOverflow,
            section.section(),
            section.offset(),
            "Integer overflow while allocating RGBA layer image",
        )
    })?);

    for index in 0..pixel_count {
        rgba.push(red[index]);
        rgba.push(green[index]);
        rgba.push(blue[index]);
        rgba.push(alpha[index]);
    }

    Ok(LayerRgbaImage {
        name: record.node.name.clone(),
        width,
        height,
        rgba,
    })
}

fn read_required_channel<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    layer_info_end: u64,
    document: &DocumentInfo,
    record: &ParsedLayerRecord,
    channel_id: i16,
    width: u32,
    height: u32,
) -> Result<Vec<u8>, ParseError> {
    read_optional_channel(
        section,
        layer_info_end,
        document,
        record,
        channel_id,
        width,
        height,
    )?
    .ok_or_else(|| {
        unsupported_layer_image_error(
            section.section(),
            section.offset(),
            format!(
                "Layer {} is missing required channel {}",
                record.node.id, channel_id
            ),
        )
    })
}

fn read_optional_channel<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    layer_info_end: u64,
    document: &DocumentInfo,
    record: &ParsedLayerRecord,
    channel_id: i16,
    width: u32,
    height: u32,
) -> Result<Option<Vec<u8>>, ParseError> {
    let Some(channel) = record
        .channels
        .iter()
        .find(|channel| channel.id == channel_id)
    else {
        return Ok(None);
    };

    Ok(Some(read_channel_pixels(
        section,
        layer_info_end,
        document,
        channel,
        width,
        height,
    )?))
}

fn read_channel_pixels<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    layer_info_end: u64,
    document: &DocumentInfo,
    channel: &ParsedLayerChannel,
    width: u32,
    height: u32,
) -> Result<Vec<u8>, ParseError> {
    if channel.length < 2 {
        return Err(unsupported_layer_image_error(
            section.section(),
            channel.data_offset,
            format!(
                "Layer channel {} is shorter than its compression header",
                channel.id
            ),
        ));
    }

    section.seek_to(channel.data_offset)?;
    ensure_subsection_remaining(
        section,
        layer_info_end,
        channel.length,
        "reading channel data",
    )?;
    let channel_end = channel
        .data_offset
        .checked_add(channel.length)
        .ok_or_else(|| {
            ParseError::new(
                ParseErrorCode::IntegerOverflow,
                section.section(),
                channel.data_offset,
                "Integer overflow while calculating channel end",
            )
        })?;
    let compression = read_u16_until(section, channel_end)?;

    match compression {
        0 => read_raw_channel(section, channel_end, width, height),
        1 => read_packbits_channel(section, channel_end, document, width, height),
        2 | 3 => Err(unsupported_layer_image_error(
            section.section(),
            channel.data_offset,
            format!(
                "ZIP-compressed layer channel {} is not supported yet",
                channel.id
            ),
        )),
        other => Err(unsupported_layer_image_error(
            section.section(),
            channel.data_offset,
            format!("Unsupported layer channel compression: {other}"),
        )),
    }
}

fn read_raw_channel<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    channel_end: u64,
    width: u32,
    height: u32,
) -> Result<Vec<u8>, ParseError> {
    let pixel_count = checked_pixel_count(width, height, section.section(), section.offset())?;
    read_bytes_until(section, channel_end, pixel_count as u64)
}

fn read_packbits_channel<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    channel_end: u64,
    document: &DocumentInfo,
    width: u32,
    height: u32,
) -> Result<Vec<u8>, ParseError> {
    let mut row_lengths = Vec::with_capacity(height as usize);
    for _ in 0..height {
        let row_length = if document.format == "PSB" {
            read_u32_until(section, channel_end)?
        } else {
            u32::from(read_u16_until(section, channel_end)?)
        };
        row_lengths.push(row_length as u64);
    }

    let pixel_count = checked_pixel_count(width, height, section.section(), section.offset())?;
    let mut pixels = Vec::with_capacity(pixel_count);
    for row_length in row_lengths {
        let compressed_row = read_bytes_until(section, channel_end, row_length)?;
        let row = decode_packbits_row(
            &compressed_row,
            width as usize,
            section.section(),
            section.offset(),
        )?;
        pixels.extend_from_slice(&row);
    }

    Ok(pixels)
}

fn decode_packbits_row(
    compressed_row: &[u8],
    expected_width: usize,
    section: &str,
    offset: u64,
) -> Result<Vec<u8>, ParseError> {
    let mut decoded = Vec::with_capacity(expected_width);
    let mut index = 0;

    while index < compressed_row.len() && decoded.len() < expected_width {
        let header = compressed_row[index] as i8;
        index += 1;

        if header >= 0 {
            let count = header as usize + 1;
            if index + count > compressed_row.len() {
                return Err(unsupported_layer_image_error(
                    section,
                    offset,
                    "PackBits literal run exceeds row data",
                ));
            }
            decoded.extend_from_slice(&compressed_row[index..index + count]);
            index += count;
        } else if header != -128 {
            let count = 1_usize + (-(header as i16) as usize);
            if index >= compressed_row.len() {
                return Err(unsupported_layer_image_error(
                    section,
                    offset,
                    "PackBits repeat run is missing its value byte",
                ));
            }
            let value = compressed_row[index];
            index += 1;
            decoded.extend(std::iter::repeat_n(value, count));
        }
    }

    if decoded.len() != expected_width {
        return Err(unsupported_layer_image_error(
            section,
            offset,
            format!(
                "PackBits row decoded to {} bytes, expected {expected_width}",
                decoded.len()
            ),
        ));
    }

    Ok(decoded)
}

fn layer_dimension<R: Read + Seek>(
    end: i32,
    start: i32,
    label: &str,
    section: &SectionReader<'_, R>,
) -> Result<u32, ParseError> {
    let dimension = end.checked_sub(start).ok_or_else(|| {
        ParseError::new(
            ParseErrorCode::IntegerOverflow,
            section.section(),
            section.offset(),
            format!("Integer overflow while calculating layer {label}"),
        )
    })?;

    if dimension <= 0 {
        return Err(unsupported_layer_image_error(
            section.section(),
            section.offset(),
            format!("Layer {label} must be greater than zero"),
        ));
    }

    Ok(dimension as u32)
}

fn checked_pixel_count(
    width: u32,
    height: u32,
    section: &str,
    offset: u64,
) -> Result<usize, ParseError> {
    let pixel_count = u64::from(width)
        .checked_mul(u64::from(height))
        .ok_or_else(|| {
            ParseError::new(
                ParseErrorCode::IntegerOverflow,
                section,
                offset,
                "Integer overflow while calculating layer pixel count",
            )
        })?;

    usize::try_from(pixel_count).map_err(|_| {
        ParseError::new(
            ParseErrorCode::IntegerOverflow,
            section,
            offset,
            format!("Layer pixel count {pixel_count} does not fit in memory"),
        )
    })
}

fn layer_not_found_error(section: &str, offset: u64, layer_id: &str) -> ParseError {
    ParseError::new(
        ParseErrorCode::LayerNotFound,
        section,
        offset,
        format!("Layer not found: {layer_id}"),
    )
}

fn unsupported_layer_image_error(
    section: &str,
    offset: u64,
    message: impl Into<String>,
) -> ParseError {
    ParseError::new(
        ParseErrorCode::LayerImageUnsupported,
        section,
        offset,
        message,
    )
}

#[derive(Debug, Clone, PartialEq)]
struct GroupFrame {
    node: LayerNode,
}

fn build_layer_tree(flat_layers: Vec<LayerNode>) -> (Vec<LayerNode>, Vec<ParseWarning>) {
    let mut roots = Vec::new();
    let mut stack: Vec<GroupFrame> = Vec::new();
    let mut warnings = Vec::new();

    for layer in flat_layers.into_iter().rev() {
        if is_group_boundary(&layer) {
            if let Some(frame) = stack.pop() {
                append_completed_group(frame, &mut stack, &mut roots);
            } else {
                warnings.push(warning(
                    ParseWarningCode::UnmatchedLayerGroupBoundary,
                    "LayerTree",
                    0,
                    format!(
                        "Layer group boundary without matching group: {}",
                        layer.name
                    ),
                ));
            }
            continue;
        }

        if is_group_start(&layer) {
            stack.push(GroupFrame { node: layer });
            continue;
        }

        append_layer_to_current_parent(layer, &mut stack, &mut roots);
    }

    while let Some(frame) = stack.pop() {
        warnings.push(warning(
            ParseWarningCode::UnclosedLayerGroup,
            "LayerTree",
            0,
            format!("Layer group without matching boundary: {}", frame.node.name),
        ));
        append_completed_group(frame, &mut stack, &mut roots);
    }

    roots.reverse();
    (roots, warnings)
}

fn append_completed_group(
    mut frame: GroupFrame,
    stack: &mut Vec<GroupFrame>,
    roots: &mut Vec<LayerNode>,
) {
    frame.node.children.reverse();
    append_layer_to_current_parent(frame.node, stack, roots);
}

fn append_layer_to_current_parent(
    layer: LayerNode,
    stack: &mut [GroupFrame],
    roots: &mut Vec<LayerNode>,
) {
    if let Some(parent) = stack.last_mut() {
        parent.node.children.push(layer);
    } else {
        roots.push(layer);
    }
}

fn is_group_start(layer: &LayerNode) -> bool {
    layer.section_divider.as_ref().is_some_and(|divider| {
        matches!(divider.divider_type.as_str(), "openFolder" | "closedFolder")
    })
}

fn is_group_boundary(layer: &LayerNode) -> bool {
    layer
        .section_divider
        .as_ref()
        .is_some_and(|divider| divider.divider_type.as_str() == "boundingSectionDivider")
}

fn read_layer_record<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    document: &DocumentInfo,
    layer_info_end: u64,
    index: u16,
) -> Result<ParsedLayerRecord, ParseError> {
    let bbox = LayerBounds {
        top: read_i32_in_layer_info(section, layer_info_end)?,
        left: read_i32_in_layer_info(section, layer_info_end)?,
        bottom: read_i32_in_layer_info(section, layer_info_end)?,
        right: read_i32_in_layer_info(section, layer_info_end)?,
    };

    let channel_count = read_u16_in_layer_info(section, layer_info_end)?;
    let mut channels = Vec::with_capacity(channel_count as usize);
    for _ in 0..channel_count {
        let channel_id = read_i16_in_layer_info(section, layer_info_end)?;
        let channel_length = read_channel_data_length(section, document, layer_info_end)?;
        channels.push(ParsedLayerChannel {
            id: channel_id,
            length: channel_length,
            data_offset: 0,
        });
    }

    let blend_mode_signature = read_u32_in_layer_info(section, layer_info_end)?;
    if !matches!(
        blend_mode_signature,
        BLEND_MODE_SIGNATURE_8BIM | BLEND_MODE_SIGNATURE_8B64
    ) {
        return Err(ParseError::new(
            ParseErrorCode::InvalidLayerRecord,
            section.section(),
            section.offset().saturating_sub(4),
            format!("Invalid blend mode signature: 0x{blend_mode_signature:08x}"),
        ));
    }

    let _blend_mode_key = read_u32_in_layer_info(section, layer_info_end)?;
    let opacity = read_u8_in_layer_info(section, layer_info_end)?;
    let _clipping = read_u8_in_layer_info(section, layer_info_end)?;
    let flags = read_u8_in_layer_info(section, layer_info_end)?;
    let _filler = read_u8_in_layer_info(section, layer_info_end)?;
    let extra_data_length = u64::from(read_u32_in_layer_info(section, layer_info_end)?);
    let extra_data_end = checked_subsection_end(section, extra_data_length, "layer extra data")?;

    let extra_data = read_layer_extra_data(section, document, extra_data_end)?;
    skip_to_offset(section, extra_data_end)?;
    let id = extra_data
        .id
        .map(|id| id.to_string())
        .unwrap_or_else(|| format!("generated-{}", u32::from(index) + 1));

    Ok(ParsedLayerRecord {
        node: LayerNode {
            id,
            name: extra_data.name,
            visible: flags & 0x02 == 0,
            opacity,
            bbox,
            section_divider: extra_data.section_divider,
            colors: extra_data.colors,
            shape: extra_data.shape,
            children: Vec::new(),
        },
        channels,
        warnings: extra_data.warnings,
    })
}

fn read_layer_extra_data<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    document: &DocumentInfo,
    extra_data_end: u64,
) -> Result<LayerExtraData, ParseError> {
    let mut extra_data = LayerExtraData {
        name: String::new(),
        id: None,
        section_divider: None,
        colors: LayerColors {
            label: None,
            fill: None,
            stroke: None,
            text: None,
        },
        shape: ShapeInfo {
            corner_radius: None,
        },
        warnings: Vec::new(),
    };

    if section.offset() == extra_data_end {
        return Ok(extra_data);
    }

    let mask_data_length = u64::from(read_u32_until(section, extra_data_end)?);
    skip_exact_until(section, extra_data_end, mask_data_length)?;

    let blending_ranges_length = u64::from(read_u32_until(section, extra_data_end)?);
    skip_exact_until(section, extra_data_end, blending_ranges_length)?;

    extra_data.name = read_pascal_string_padded_to_four(section, extra_data_end)?;
    parse_additional_layer_info(section, document, extra_data_end, &mut extra_data)?;

    Ok(extra_data)
}

fn read_pascal_string_padded_to_four<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    end: u64,
) -> Result<String, ParseError> {
    let start = section.offset();
    let byte_count = u64::from(read_u8_until(section, end)?);
    ensure_subsection_remaining(section, end, byte_count, "reading Pascal layer name")?;

    let mut bytes = Vec::with_capacity(byte_count as usize);
    for _ in 0..byte_count {
        bytes.push(section.read_u8()?);
    }

    let consumed = section.offset().saturating_sub(start);
    let padded_length = round_up_to_multiple_of_four(consumed)?;
    skip_exact_until(section, end, padded_length.saturating_sub(consumed))?;

    Ok(String::from_utf8_lossy(&bytes)
        .trim_end_matches('\0')
        .to_string())
}

fn parse_additional_layer_info<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    document: &DocumentInfo,
    extra_data_end: u64,
    extra_data: &mut LayerExtraData,
) -> Result<(), ParseError> {
    while section.offset() < extra_data_end {
        let remaining = extra_data_end - section.offset();
        if remaining < 12 {
            let offset = section.offset();
            extra_data.warnings.push(warning(
                ParseWarningCode::TrailingLayerExtraData,
                "AdditionalLayerInfo",
                offset,
                format!("Trailing {remaining} bytes after layer extra data blocks"),
            ));
            skip_to_offset(section, extra_data_end)?;
            break;
        }

        let block_offset = section.offset();
        let signature = read_u32_until(section, extra_data_end)?;
        if !matches!(
            signature,
            BLEND_MODE_SIGNATURE_8BIM | BLEND_MODE_SIGNATURE_8B64
        ) {
            extra_data.warnings.push(warning(
                ParseWarningCode::InvalidLayerInfoSignature,
                "AdditionalLayerInfo",
                block_offset,
                format!("Invalid additional layer info signature: 0x{signature:08x}"),
            ));
            skip_to_offset(section, extra_data_end)?;
            break;
        }

        let key = read_fourcc_until(section, extra_data_end)?;
        let data_length = read_additional_info_length(section, document, extra_data_end)?;
        let data_start = section.offset();
        let data_end = match checked_offset_within(section, extra_data_end, data_length) {
            Ok(data_end) => data_end,
            Err(error) => {
                extra_data.warnings.push(warning(
                    ParseWarningCode::InvalidLayerInfoLength,
                    "AdditionalLayerInfo",
                    data_start,
                    format!(
                        "Additional layer info key {key} has invalid length {data_length}: {}",
                        error.message
                    ),
                ));
                skip_to_offset(section, extra_data_end)?;
                break;
            }
        };

        parse_additional_layer_info_block(section, data_end, &key, block_offset, extra_data)?;
        skip_to_offset(section, data_end)?;

        let padded_end = if data_length % 2 == 0 {
            data_end
        } else {
            match data_end.checked_add(1) {
                Some(padded_end) if padded_end <= extra_data_end => padded_end,
                _ => extra_data_end,
            }
        };
        skip_to_offset(section, padded_end)?;
    }

    Ok(())
}

fn parse_additional_layer_info_block<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    data_end: u64,
    key: &str,
    block_offset: u64,
    extra_data: &mut LayerExtraData,
) -> Result<(), ParseError> {
    match key {
        "luni" => parse_unicode_layer_name(section, data_end, block_offset, extra_data),
        "lyid" => parse_layer_id(section, data_end, block_offset, extra_data),
        "lsct" | "lsdk" => parse_section_divider(section, data_end, block_offset, extra_data),
        "lclr" => parse_layer_color_label(section, data_end, block_offset, extra_data),
        "SoCo" => parse_descriptor_color(
            section,
            data_end,
            block_offset,
            key,
            "fill",
            &mut extra_data.colors.fill,
            &mut extra_data.warnings,
        ),
        "vscg" | "vstk" => parse_descriptor_color(
            section,
            data_end,
            block_offset,
            key,
            "stroke",
            &mut extra_data.colors.stroke,
            &mut extra_data.warnings,
        ),
        "TySh" | "tySh" => parse_descriptor_color(
            section,
            data_end,
            block_offset,
            key,
            "text",
            &mut extra_data.colors.text,
            &mut extra_data.warnings,
        ),
        "vogk" => parse_shape_origin_descriptor(section, data_end, block_offset, extra_data),
        _ => {
            extra_data.warnings.push(warning(
                ParseWarningCode::UnsupportedLayerInfoKey,
                "AdditionalLayerInfo",
                block_offset,
                format!("Unsupported additional layer info key: {key}"),
            ));
            Ok(())
        }
    }
}

fn parse_unicode_layer_name<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    data_end: u64,
    block_offset: u64,
    extra_data: &mut LayerExtraData,
) -> Result<(), ParseError> {
    if data_end.saturating_sub(section.offset()) < 4 {
        extra_data.warnings.push(warning(
            ParseWarningCode::LayerUnicodeNameParseFailed,
            "AdditionalLayerInfo",
            block_offset,
            "Unicode layer name block is shorter than its length field",
        ));
        return Ok(());
    }

    let char_count = u64::from(read_u32_until(section, data_end)?);
    let byte_count = match char_count.checked_mul(2) {
        Some(byte_count) => byte_count,
        None => {
            extra_data.warnings.push(warning(
                ParseWarningCode::LayerUnicodeNameParseFailed,
                "AdditionalLayerInfo",
                block_offset,
                "Unicode layer name length overflowed",
            ));
            return Ok(());
        }
    };

    if data_end.saturating_sub(section.offset()) < byte_count {
        extra_data.warnings.push(warning(
            ParseWarningCode::LayerUnicodeNameParseFailed,
            "AdditionalLayerInfo",
            block_offset,
            format!("Unicode layer name expects {byte_count} bytes but block is shorter"),
        ));
        return Ok(());
    }

    let mut code_units = Vec::with_capacity(char_count as usize);
    for _ in 0..char_count {
        code_units.push(section.read_u16()?);
    }

    match String::from_utf16(&code_units) {
        Ok(name) => {
            extra_data.name = name.trim_end_matches('\0').to_string();
        }
        Err(source) => {
            extra_data.warnings.push(warning(
                ParseWarningCode::LayerUnicodeNameParseFailed,
                "AdditionalLayerInfo",
                block_offset,
                format!("Failed to decode UTF-16 layer name: {source}"),
            ));
        }
    }

    Ok(())
}

fn parse_layer_id<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    data_end: u64,
    block_offset: u64,
    extra_data: &mut LayerExtraData,
) -> Result<(), ParseError> {
    if data_end.saturating_sub(section.offset()) < 4 {
        extra_data.warnings.push(warning(
            ParseWarningCode::LayerIdParseFailed,
            "AdditionalLayerInfo",
            block_offset,
            "Layer ID block is shorter than 4 bytes",
        ));
        return Ok(());
    }

    extra_data.id = Some(read_u32_until(section, data_end)?);
    Ok(())
}

fn parse_section_divider<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    data_end: u64,
    block_offset: u64,
    extra_data: &mut LayerExtraData,
) -> Result<(), ParseError> {
    if data_end.saturating_sub(section.offset()) < 4 {
        extra_data.warnings.push(warning(
            ParseWarningCode::SectionDividerParseFailed,
            "AdditionalLayerInfo",
            block_offset,
            "Section divider block is shorter than 4 bytes",
        ));
        return Ok(());
    }

    let divider_type_id = read_u32_until(section, data_end)?;
    let blend_mode = if data_end.saturating_sub(section.offset()) >= 8 {
        let signature = read_u32_until(section, data_end)?;
        if matches!(
            signature,
            BLEND_MODE_SIGNATURE_8BIM | BLEND_MODE_SIGNATURE_8B64
        ) {
            Some(read_fourcc_until(section, data_end)?)
        } else {
            extra_data.warnings.push(warning(
                ParseWarningCode::SectionDividerParseFailed,
                "AdditionalLayerInfo",
                block_offset,
                format!("Invalid section divider blend mode signature: 0x{signature:08x}"),
            ));
            None
        }
    } else {
        None
    };
    let subtype = if data_end.saturating_sub(section.offset()) >= 4 {
        Some(read_u32_until(section, data_end)?)
    } else {
        None
    };

    extra_data.section_divider = Some(SectionDivider {
        divider_type: section_divider_type_name(divider_type_id).to_string(),
        blend_mode,
        subtype,
    });
    Ok(())
}

fn parse_layer_color_label<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    data_end: u64,
    block_offset: u64,
    extra_data: &mut LayerExtraData,
) -> Result<(), ParseError> {
    if data_end.saturating_sub(section.offset()) < 2 {
        extra_data.warnings.push(warning(
            ParseWarningCode::LayerColorLabelParseFailed,
            "AdditionalLayerInfo",
            block_offset,
            "Layer color label block is shorter than 2 bytes",
        ));
        return Ok(());
    }

    let label_id = read_u16_until(section, data_end)?;
    extra_data.colors.label = layer_color_label_name(label_id).map(str::to_string);
    if label_id > 7 {
        extra_data.warnings.push(warning(
            ParseWarningCode::UnknownLayerColorLabel,
            "AdditionalLayerInfo",
            block_offset,
            format!("Unknown Photoshop layer color label id: {label_id}"),
        ));
    }

    Ok(())
}

fn parse_descriptor_color<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    data_end: u64,
    block_offset: u64,
    key: &str,
    color_role: &str,
    target: &mut Option<ColorValue>,
    warnings: &mut Vec<ParseWarning>,
) -> Result<(), ParseError> {
    let length = data_end.saturating_sub(section.offset());
    if length > MAX_ADDITIONAL_INFO_PARSE_BYTES {
        warnings.push(warning(
            ParseWarningCode::LayerDescriptorTooLarge,
            "AdditionalLayerInfo",
            block_offset,
            format!("Descriptor key {key} is {length} bytes; skipped {color_role} color parsing"),
        ));
        return Ok(());
    }

    let bytes = read_bytes_until(section, data_end, length)?;
    if let Some(color) = extract_rgb_color_from_descriptor_bytes(&bytes) {
        *target = Some(color);
    } else {
        warnings.push(warning(
            ParseWarningCode::LayerColorParseFailed,
            "AdditionalLayerInfo",
            block_offset,
            format!("Could not identify {color_role} RGB color in descriptor key {key}"),
        ));
    }

    Ok(())
}

fn parse_shape_origin_descriptor<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    data_end: u64,
    block_offset: u64,
    extra_data: &mut LayerExtraData,
) -> Result<(), ParseError> {
    let length = data_end.saturating_sub(section.offset());
    if length > MAX_ADDITIONAL_INFO_PARSE_BYTES {
        extra_data.warnings.push(warning(
            ParseWarningCode::LayerDescriptorTooLarge,
            "AdditionalLayerInfo",
            block_offset,
            format!("Descriptor key vogk is {length} bytes; skipped corner radius parsing"),
        ));
        return Ok(());
    }

    let bytes = read_bytes_until(section, data_end, length)?;
    if let Some(radius) = extract_corner_radius_from_descriptor_bytes(&bytes) {
        extra_data.shape.corner_radius = Some(radius);
    } else {
        extra_data.warnings.push(warning(
            ParseWarningCode::ShapeCornerRadiusParseFailed,
            "AdditionalLayerInfo",
            block_offset,
            "Could not identify rounded rectangle corner radius in descriptor key vogk",
        ));
    }

    Ok(())
}

fn read_section_length<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    document: &DocumentInfo,
) -> Result<u64, ParseError> {
    if document.format == "PSB" {
        section.read_u64()
    } else {
        section.read_u32().map(u64::from)
    }
}

fn read_additional_info_length<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    document: &DocumentInfo,
    extra_data_end: u64,
) -> Result<u64, ParseError> {
    let length_offset = section.offset();
    let first = read_u32_until(section, extra_data_end)?;
    if document.format != "PSB" || extra_data_end.saturating_sub(section.offset()) < 4 {
        return Ok(u64::from(first));
    }

    let second = read_u32_until(section, extra_data_end)?;
    let after_u64 = section.offset();
    let u32_length = u64::from(first);
    let u64_length = (u64::from(first) << 32) | u64::from(second);
    let u32_data_start = length_offset + 4;
    let u64_data_start = after_u64;
    let u32_boundary =
        candidate_block_boundary(section, u32_data_start, u32_length, extra_data_end)?;
    let u64_boundary =
        candidate_block_boundary(section, u64_data_start, u64_length, extra_data_end)?;

    // Photoshop PSB files in the wild may use either the strict 8-byte
    // Additional Layer Info length or the PSD-style 4-byte length. Choose the
    // candidate that lands on the next block signature or the extra-data end.
    let use_u64 = match (u32_boundary, u64_boundary) {
        (false, true) => true,
        (true, true) if first == 0 => true,
        _ => false,
    };

    if use_u64 {
        section.seek_to(u64_data_start)?;
        Ok(u64_length)
    } else {
        section.seek_to(u32_data_start)?;
        Ok(u32_length)
    }
}

fn read_channel_data_length<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    document: &DocumentInfo,
    layer_info_end: u64,
) -> Result<u64, ParseError> {
    if document.format == "PSB" {
        read_u64_in_layer_info(section, layer_info_end)
    } else {
        read_u32_in_layer_info(section, layer_info_end).map(u64::from)
    }
}

fn normalized_layer_count(raw_layer_count: i16) -> u16 {
    if raw_layer_count < 0 {
        (-(raw_layer_count as i32)) as u16
    } else {
        raw_layer_count as u16
    }
}

fn read_u8_in_layer_info<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    layer_info_end: u64,
) -> Result<u8, ParseError> {
    ensure_subsection_remaining(section, layer_info_end, 1, "reading layer info u8")?;
    section.read_u8()
}

fn read_u16_in_layer_info<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    layer_info_end: u64,
) -> Result<u16, ParseError> {
    ensure_subsection_remaining(section, layer_info_end, 2, "reading layer info u16")?;
    section.read_u16()
}

fn read_u32_in_layer_info<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    layer_info_end: u64,
) -> Result<u32, ParseError> {
    read_u32_until(section, layer_info_end)
}

fn read_u64_in_layer_info<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    layer_info_end: u64,
) -> Result<u64, ParseError> {
    ensure_subsection_remaining(section, layer_info_end, 8, "reading layer info u64")?;
    section.read_u64()
}

fn read_i16_in_layer_info<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    layer_info_end: u64,
) -> Result<i16, ParseError> {
    ensure_subsection_remaining(section, layer_info_end, 2, "reading layer info i16")?;
    section.read_i16()
}

fn read_i32_in_layer_info<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    layer_info_end: u64,
) -> Result<i32, ParseError> {
    ensure_subsection_remaining(section, layer_info_end, 4, "reading layer info i32")?;
    section.read_i32()
}

fn read_u8_until<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    end: u64,
) -> Result<u8, ParseError> {
    ensure_subsection_remaining(section, end, 1, "reading u8")?;
    section.read_u8()
}

fn read_u32_until<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    end: u64,
) -> Result<u32, ParseError> {
    ensure_subsection_remaining(section, end, 4, "reading u32")?;
    section.read_u32()
}

fn read_u16_until<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    end: u64,
) -> Result<u16, ParseError> {
    ensure_subsection_remaining(section, end, 2, "reading u16")?;
    section.read_u16()
}

fn read_fourcc_until<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    end: u64,
) -> Result<String, ParseError> {
    let bytes = read_bytes_until(section, end, 4)?;
    Ok(String::from_utf8_lossy(&bytes).to_string())
}

fn read_bytes_until<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    end: u64,
    byte_count: u64,
) -> Result<Vec<u8>, ParseError> {
    ensure_subsection_remaining(section, end, byte_count, "reading bytes")?;
    let mut bytes = Vec::with_capacity(byte_count as usize);
    for _ in 0..byte_count {
        bytes.push(section.read_u8()?);
    }
    Ok(bytes)
}

fn skip_exact_in_layer_info<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    layer_info_end: u64,
    byte_count: u64,
) -> Result<(), ParseError> {
    skip_exact_until(section, layer_info_end, byte_count)
}

fn skip_exact_until<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    end: u64,
    byte_count: u64,
) -> Result<(), ParseError> {
    ensure_subsection_remaining(section, end, byte_count, "skipping bytes")?;
    section.skip_exact(byte_count)
}

fn skip_to_offset<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    target: u64,
) -> Result<(), ParseError> {
    if section.offset() > target {
        return Err(ParseError::new(
            ParseErrorCode::InvalidSectionLength,
            section.section(),
            section.offset(),
            format!(
                "Parser advanced past subsection end: offset {}, subsection end {target}",
                section.offset()
            ),
        ));
    }

    section.skip_exact(target - section.offset())
}

fn checked_subsection_end<R: Read + Seek>(
    section: &SectionReader<'_, R>,
    length: u64,
    context: &str,
) -> Result<u64, ParseError> {
    let start = section.offset();
    let end = start.checked_add(length).ok_or_else(|| {
        ParseError::new(
            ParseErrorCode::IntegerOverflow,
            section.section(),
            start,
            format!("Integer overflow while calculating {context} end"),
        )
    })?;

    if end > section.end() {
        return Err(ParseError::new(
            ParseErrorCode::InvalidSectionLength,
            section.section(),
            start,
            format!(
                "{context} length {length} at offset {start} exceeds section end {}",
                section.end()
            ),
        ));
    }

    Ok(end)
}

fn checked_offset_within<R: Read + Seek>(
    section: &SectionReader<'_, R>,
    limit: u64,
    length: u64,
) -> Result<u64, ParseError> {
    let start = section.offset();
    let end = start.checked_add(length).ok_or_else(|| {
        ParseError::new(
            ParseErrorCode::IntegerOverflow,
            section.section(),
            start,
            format!("Integer overflow while calculating range end: {start} + {length}"),
        )
    })?;

    if end > limit {
        return Err(ParseError::new(
            ParseErrorCode::InvalidSectionLength,
            section.section(),
            start,
            format!("Range {start}..{end} exceeds subsection end {limit}"),
        ));
    }

    Ok(end)
}

fn candidate_block_boundary<R: Read + Seek>(
    section: &mut SectionReader<'_, R>,
    data_start: u64,
    data_length: u64,
    extra_data_end: u64,
) -> Result<bool, ParseError> {
    let Some(data_end) = data_start.checked_add(data_length) else {
        return Ok(false);
    };
    let Some(padded_end) = data_end.checked_add(data_length % 2) else {
        return Ok(false);
    };
    if padded_end > extra_data_end {
        return Ok(false);
    }
    if padded_end == extra_data_end {
        return Ok(true);
    }
    if extra_data_end - padded_end < 4 {
        return Ok(false);
    }

    let original_offset = section.offset();
    section.seek_to(padded_end)?;
    let signature = section.read_u32()?;
    section.seek_to(original_offset)?;

    Ok(matches!(
        signature,
        BLEND_MODE_SIGNATURE_8BIM | BLEND_MODE_SIGNATURE_8B64
    ))
}

fn ensure_subsection_remaining<R: Read + Seek>(
    section: &SectionReader<'_, R>,
    end: u64,
    byte_count: u64,
    context: &str,
) -> Result<(), ParseError> {
    let start = section.offset();
    let requested_end = start.checked_add(byte_count).ok_or_else(|| {
        ParseError::new(
            ParseErrorCode::IntegerOverflow,
            section.section(),
            start,
            format!("Integer overflow while {context}"),
        )
    })?;

    if requested_end > end {
        return Err(ParseError::new(
            ParseErrorCode::InvalidSectionLength,
            section.section(),
            start,
            format!(
                "Subsection boundary exceeded while {context}: requested range {start}..{requested_end}, subsection end {end}"
            ),
        ));
    }

    Ok(())
}

fn round_up_to_multiple_of_four(value: u64) -> Result<u64, ParseError> {
    value
        .checked_add(3)
        .map(|value| value / 4 * 4)
        .ok_or_else(|| {
            ParseError::new(
                ParseErrorCode::IntegerOverflow,
                "LayerAndMaskInfo",
                value,
                "Integer overflow while padding Pascal string",
            )
        })
}

fn warning(
    code: ParseWarningCode,
    section: impl Into<String>,
    offset: u64,
    message: impl Into<String>,
) -> ParseWarning {
    ParseWarning::new(code, section, offset, message)
}

fn section_divider_type_name(divider_type_id: u32) -> &'static str {
    match divider_type_id {
        0 => "other",
        1 => "openFolder",
        2 => "closedFolder",
        3 => "boundingSectionDivider",
        _ => "unknown",
    }
}

fn layer_color_label_name(label_id: u16) -> Option<&'static str> {
    match label_id {
        0 => None,
        1 => Some("red"),
        2 => Some("orange"),
        3 => Some("yellow"),
        4 => Some("green"),
        5 => Some("blue"),
        6 => Some("violet"),
        7 => Some("gray"),
        _ => None,
    }
}

fn extract_rgb_color_from_descriptor_bytes(bytes: &[u8]) -> Option<ColorValue> {
    let red = find_descriptor_double(bytes, b"Rd  ")?;
    let green = find_descriptor_double(bytes, b"Grn ")?;
    let blue = find_descriptor_double(bytes, b"Bl  ")?;
    if !(0.0..=255.0).contains(&red)
        || !(0.0..=255.0).contains(&green)
        || !(0.0..=255.0).contains(&blue)
    {
        return None;
    }

    let red = red.round() as u16;
    let green = green.round() as u16;
    let blue = blue.round() as u16;

    Some(ColorValue {
        color_space: "RGB".to_string(),
        components: vec![red, green, blue],
        hex: Some(format!("#{red:02X}{green:02X}{blue:02X}")),
    })
}

fn extract_corner_radius_from_descriptor_bytes(bytes: &[u8]) -> Option<CornerRadius> {
    let uniform = first_descriptor_double_by_keys(
        bytes,
        &[
            b"Rds ".as_slice(),
            b"radi".as_slice(),
            b"Rd  ".as_slice(),
            b"radius".as_slice(),
            b"cornerRadius".as_slice(),
        ],
    );
    let top_left = first_descriptor_double_by_keys(
        bytes,
        &[
            b"topLeft".as_slice(),
            b"TopL".as_slice(),
            b"tl  ".as_slice(),
            b"TL  ".as_slice(),
        ],
    );
    let top_right = first_descriptor_double_by_keys(
        bytes,
        &[
            b"topRight".as_slice(),
            b"TopR".as_slice(),
            b"tr  ".as_slice(),
            b"TR  ".as_slice(),
        ],
    );
    let bottom_right = first_descriptor_double_by_keys(
        bytes,
        &[
            b"bottomRight".as_slice(),
            b"BtmR".as_slice(),
            b"br  ".as_slice(),
            b"BR  ".as_slice(),
        ],
    );
    let bottom_left = first_descriptor_double_by_keys(
        bytes,
        &[
            b"bottomLeft".as_slice(),
            b"BtmL".as_slice(),
            b"bl  ".as_slice(),
            b"BL  ".as_slice(),
        ],
    );

    match (top_left, top_right, bottom_right, bottom_left) {
        (Some(top_left), Some(top_right), Some(bottom_right), Some(bottom_left)) => {
            Some(CornerRadius::PerCorner {
                top_left,
                top_right,
                bottom_right,
                bottom_left,
            })
        }
        _ => uniform.map(CornerRadius::Uniform),
    }
}

fn first_descriptor_double_by_keys(bytes: &[u8], keys: &[&[u8]]) -> Option<f64> {
    keys.iter()
        .filter_map(|key| find_descriptor_double_by_key(bytes, key))
        .find(|value| value.is_finite() && *value >= 0.0)
}

fn find_descriptor_double(bytes: &[u8], key: &[u8; 4]) -> Option<f64> {
    find_descriptor_double_by_key(bytes, key.as_slice())
}

fn find_descriptor_double_by_key(bytes: &[u8], key: &[u8]) -> Option<f64> {
    let key_position = bytes.windows(key.len()).position(|window| window == key)?;
    let search_start = key_position + key.len();
    let search_end = (search_start + 24).min(bytes.len());
    let value_type_offset = bytes[search_start..search_end]
        .windows(4)
        .position(|window| window == b"doub")
        .map(|relative| search_start + relative)?;
    let value_start = value_type_offset + 4;
    let value_end = value_start + 8;
    if value_end > bytes.len() {
        return None;
    }

    let mut raw = [0_u8; 8];
    raw.copy_from_slice(&bytes[value_start..value_end]);
    Some(f64::from_be_bytes(raw))
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use super::*;
    use crate::parser::binary_reader::BinaryReader;

    fn psb_document() -> DocumentInfo {
        DocumentInfo {
            format: "PSB".to_string(),
            width: 100,
            height: 100,
            depth: 8,
            color_mode: "RGB".to_string(),
        }
    }

    fn psd_document() -> DocumentInfo {
        DocumentInfo {
            format: "PSD".to_string(),
            width: 100,
            height: 100,
            depth: 8,
            color_mode: "RGB".to_string(),
        }
    }

    #[test]
    fn parses_basic_psb_layer_record_and_skips_channel_data() {
        let layer_and_mask = one_layer_psb_layer_and_mask_body();
        let mut reader =
            BinaryReader::new(Cursor::new(layer_and_mask)).expect("reader should initialize");
        let mut section = reader
            .section_reader("LayerAndMaskInfo", reader.stream_len())
            .expect("section should fit");

        let parsed = parse_layer_and_mask_info(&mut section, &psb_document())
            .expect("layer info should parse");

        assert_eq!(1, parsed.layers.len());
        assert_eq!("generated-1", parsed.layers[0].id);
        assert_eq!("Hero", parsed.layers[0].name);
        assert!(!parsed.layers[0].visible);
        assert_eq!(128, parsed.layers[0].opacity);
        assert_eq!(
            LayerBounds {
                top: 10,
                left: 20,
                bottom: 110,
                right: 220,
            },
            parsed.layers[0].bbox
        );
        assert!(parsed.warnings.is_empty());
        assert_eq!(section.end(), section.offset());
    }

    #[test]
    fn parses_additional_layer_info_blocks() {
        let layer_and_mask = one_layer_psb_with_extra_blocks(vec![
            additional_info_block("luni", unicode_name_data("中文 Layer")),
            additional_info_block("lyid", 42_u32.to_be_bytes().to_vec()),
            additional_info_block("lsct", section_divider_data(1)),
            additional_info_block("lclr", layer_color_data(5)),
            additional_info_block("SoCo", descriptor_rgb_data(12.0, 34.0, 56.0)),
        ]);
        let mut reader =
            BinaryReader::new(Cursor::new(layer_and_mask)).expect("reader should initialize");
        let mut section = reader
            .section_reader("LayerAndMaskInfo", reader.stream_len())
            .expect("section should fit");

        let parsed = parse_layer_and_mask_info(&mut section, &psb_document())
            .expect("layer info should parse");

        assert_eq!(1, parsed.layers.len());
        assert_eq!("42", parsed.layers[0].id);
        assert_eq!("中文 Layer", parsed.layers[0].name);
        assert_eq!("blue", parsed.layers[0].colors.label.as_deref().unwrap());
        assert_eq!(
            Some(&ColorValue {
                color_space: "RGB".to_string(),
                components: vec![12, 34, 56],
                hex: Some("#0C2238".to_string()),
            }),
            parsed.layers[0].colors.fill.as_ref()
        );
        assert_eq!(
            Some(&SectionDivider {
                divider_type: "openFolder".to_string(),
                blend_mode: Some("norm".to_string()),
                subtype: Some(0),
            }),
            parsed.layers[0].section_divider.as_ref()
        );
        assert_eq!(1, parsed.warnings.len());
        assert_eq!("UNCLOSED_LAYER_GROUP", parsed.warnings[0].code);
        assert_eq!(section.end(), section.offset());
    }

    #[test]
    fn unknown_additional_layer_info_key_is_warning() {
        let layer_and_mask =
            one_layer_psb_with_extra_blocks(vec![additional_info_block("zzzz", vec![1, 2, 3])]);
        let mut reader =
            BinaryReader::new(Cursor::new(layer_and_mask)).expect("reader should initialize");
        let mut section = reader
            .section_reader("LayerAndMaskInfo", reader.stream_len())
            .expect("section should fit");

        let parsed = parse_layer_and_mask_info(&mut section, &psb_document())
            .expect("layer info should parse");

        assert_eq!(1, parsed.warnings.len());
        assert_eq!("UNSUPPORTED_LAYER_INFO_KEY", parsed.warnings[0].code);
        assert_eq!("Pascal", parsed.layers[0].name);
        assert_eq!(section.end(), section.offset());
    }

    #[test]
    fn builds_layer_tree_from_section_dividers() {
        let (layers, warnings) = build_layer_tree(vec![
            boundary_layer(),
            normal_layer("child-a"),
            normal_layer("child-b"),
            group_layer("group", "openFolder"),
            normal_layer("after-group"),
        ]);

        assert!(warnings.is_empty());
        assert_eq!(2, layers.len());
        assert_eq!("group", layers[0].name);
        assert_eq!(
            vec!["child-a".to_string(), "child-b".to_string()],
            layers[0]
                .children
                .iter()
                .map(|layer| layer.name.clone())
                .collect::<Vec<_>>()
        );
        assert_eq!("after-group", layers[1].name);
    }

    #[test]
    fn builds_nested_layer_tree_and_empty_groups() {
        let (layers, warnings) = build_layer_tree(vec![
            boundary_layer(),
            normal_layer("outer-child"),
            boundary_layer(),
            normal_layer("inner-child"),
            group_layer("inner", "closedFolder"),
            boundary_layer(),
            group_layer("empty", "openFolder"),
            group_layer("outer", "openFolder"),
        ]);

        assert!(warnings.is_empty());
        assert_eq!(1, layers.len());
        assert_eq!("outer", layers[0].name);
        assert_eq!(3, layers[0].children.len());
        assert_eq!("outer-child", layers[0].children[0].name);
        assert_eq!("inner", layers[0].children[1].name);
        assert_eq!("inner-child", layers[0].children[1].children[0].name);
        assert_eq!("empty", layers[0].children[2].name);
        assert!(layers[0].children[2].children.is_empty());
    }

    #[test]
    fn layer_tree_warns_for_unmatched_boundaries() {
        let (layers, warnings) = build_layer_tree(vec![boundary_layer(), normal_layer("top")]);

        assert_eq!(vec!["top".to_string()], layer_names(&layers));
        assert_eq!(1, warnings.len());
        assert_eq!("UNMATCHED_LAYER_GROUP_BOUNDARY", warnings[0].code);
    }

    #[test]
    fn layer_tree_warns_for_unclosed_groups() {
        let (layers, warnings) = build_layer_tree(vec![
            normal_layer("child"),
            group_layer("group", "openFolder"),
        ]);

        assert_eq!(1, layers.len());
        assert_eq!("group", layers[0].name);
        assert_eq!("child", layers[0].children[0].name);
        assert_eq!(1, warnings.len());
        assert_eq!("UNCLOSED_LAYER_GROUP", warnings[0].code);
    }

    #[test]
    fn parses_strict_psb_eight_byte_additional_info_length() {
        let layer_and_mask = one_layer_psb_with_extra_blocks(vec![additional_info_block_with_len(
            "lyid",
            99_u32.to_be_bytes().to_vec(),
            AdditionalInfoLengthSize::Eight,
        )]);
        let mut reader =
            BinaryReader::new(Cursor::new(layer_and_mask)).expect("reader should initialize");
        let mut section = reader
            .section_reader("LayerAndMaskInfo", reader.stream_len())
            .expect("section should fit");

        let parsed = parse_layer_and_mask_info(&mut section, &psb_document())
            .expect("layer info should parse");

        assert_eq!("99", parsed.layers[0].id);
        assert!(parsed.warnings.is_empty());
        assert_eq!(section.end(), section.offset());
    }

    #[test]
    fn parses_psb_four_byte_additional_info_length_compatibility_blocks() {
        let layer_and_mask = one_layer_psb_with_extra_blocks(vec![
            additional_info_block_with_len(
                "lyid",
                77_u32.to_be_bytes().to_vec(),
                AdditionalInfoLengthSize::Four,
            ),
            additional_info_block_with_len(
                "luni",
                unicode_name_data("Four byte PSB"),
                AdditionalInfoLengthSize::Four,
            ),
        ]);
        let mut reader =
            BinaryReader::new(Cursor::new(layer_and_mask)).expect("reader should initialize");
        let mut section = reader
            .section_reader("LayerAndMaskInfo", reader.stream_len())
            .expect("section should fit");

        let parsed = parse_layer_and_mask_info(&mut section, &psb_document())
            .expect("layer info should parse");

        assert_eq!("77", parsed.layers[0].id);
        assert_eq!("Four byte PSB", parsed.layers[0].name);
        assert!(parsed.warnings.is_empty());
        assert_eq!(section.end(), section.offset());
    }

    #[test]
    fn parses_mixed_psb_additional_info_length_sizes() {
        let layer_and_mask = one_layer_psb_with_extra_blocks(vec![
            additional_info_block_with_len(
                "lyid",
                55_u32.to_be_bytes().to_vec(),
                AdditionalInfoLengthSize::Four,
            ),
            additional_info_block_with_len(
                "lclr",
                layer_color_data(1),
                AdditionalInfoLengthSize::Eight,
            ),
        ]);
        let mut reader =
            BinaryReader::new(Cursor::new(layer_and_mask)).expect("reader should initialize");
        let mut section = reader
            .section_reader("LayerAndMaskInfo", reader.stream_len())
            .expect("section should fit");

        let parsed = parse_layer_and_mask_info(&mut section, &psb_document())
            .expect("layer info should parse");

        assert_eq!("55", parsed.layers[0].id);
        assert_eq!("red", parsed.layers[0].colors.label.as_deref().unwrap());
        assert!(parsed.warnings.is_empty());
        assert_eq!(section.end(), section.offset());
    }

    #[test]
    fn unsupported_descriptor_colors_remain_null_with_warning() {
        let layer_and_mask = one_layer_psb_with_extra_blocks(vec![
            additional_info_block("SoCo", vec![1, 2, 3, 4]),
            additional_info_block("TySh", vec![5, 6, 7, 8]),
        ]);
        let mut reader =
            BinaryReader::new(Cursor::new(layer_and_mask)).expect("reader should initialize");
        let mut section = reader
            .section_reader("LayerAndMaskInfo", reader.stream_len())
            .expect("section should fit");

        let parsed = parse_layer_and_mask_info(&mut section, &psb_document())
            .expect("layer info should parse");

        assert_eq!(None, parsed.layers[0].colors.fill);
        assert_eq!(None, parsed.layers[0].colors.text);
        assert_eq!(2, parsed.warnings.len());
        assert!(
            parsed
                .warnings
                .iter()
                .all(|warning| warning.code == "LAYER_COLOR_PARSE_FAILED")
        );
    }

    #[test]
    fn parses_stroke_and_text_descriptor_colors() {
        let layer_and_mask = one_layer_psb_with_extra_blocks(vec![
            additional_info_block("vscg", descriptor_rgb_data(1.0, 2.0, 3.0)),
            additional_info_block("TySh", descriptor_rgb_data(200.0, 201.0, 202.0)),
        ]);
        let mut reader =
            BinaryReader::new(Cursor::new(layer_and_mask)).expect("reader should initialize");
        let mut section = reader
            .section_reader("LayerAndMaskInfo", reader.stream_len())
            .expect("section should fit");

        let parsed = parse_layer_and_mask_info(&mut section, &psb_document())
            .expect("layer info should parse");

        assert_eq!(
            Some(&ColorValue {
                color_space: "RGB".to_string(),
                components: vec![1, 2, 3],
                hex: Some("#010203".to_string()),
            }),
            parsed.layers[0].colors.stroke.as_ref()
        );
        assert_eq!(
            Some(&ColorValue {
                color_space: "RGB".to_string(),
                components: vec![200, 201, 202],
                hex: Some("#C8C9CA".to_string()),
            }),
            parsed.layers[0].colors.text.as_ref()
        );
        assert!(parsed.warnings.is_empty());
    }

    #[test]
    fn attempts_vogk_corner_radius_parse() {
        let layer_and_mask =
            one_layer_psb_with_extra_blocks(vec![additional_info_block("vogk", radius_data(12.5))]);
        let mut reader =
            BinaryReader::new(Cursor::new(layer_and_mask)).expect("reader should initialize");
        let mut section = reader
            .section_reader("LayerAndMaskInfo", reader.stream_len())
            .expect("section should fit");

        let parsed = parse_layer_and_mask_info(&mut section, &psb_document())
            .expect("layer info should parse");

        assert_eq!(
            Some(&CornerRadius::Uniform(12.5)),
            parsed.layers[0].shape.corner_radius.as_ref()
        );
        assert!(parsed.warnings.is_empty());
    }

    #[test]
    fn warns_when_vogk_corner_radius_is_not_identified() {
        let layer_and_mask =
            one_layer_psb_with_extra_blocks(vec![additional_info_block("vogk", vec![1, 2, 3, 4])]);
        let mut reader =
            BinaryReader::new(Cursor::new(layer_and_mask)).expect("reader should initialize");
        let mut section = reader
            .section_reader("LayerAndMaskInfo", reader.stream_len())
            .expect("section should fit");

        let parsed = parse_layer_and_mask_info(&mut section, &psb_document())
            .expect("layer info should parse");

        assert_eq!(None, parsed.layers[0].shape.corner_radius);
        assert_eq!(1, parsed.warnings.len());
        assert_eq!("SHAPE_CORNER_RADIUS_PARSE_FAILED", parsed.warnings[0].code);
    }

    #[test]
    fn parses_psd_layer_record_with_u32_channel_lengths() {
        let layer_and_mask = one_layer_psd_layer_and_mask_body();
        let mut reader =
            BinaryReader::new(Cursor::new(layer_and_mask)).expect("reader should initialize");
        let mut section = reader
            .section_reader("LayerAndMaskInfo", reader.stream_len())
            .expect("section should fit");

        let parsed = parse_layer_and_mask_info(&mut section, &psd_document())
            .expect("layer info should parse");

        assert_eq!(1, parsed.layers.len());
        assert_eq!("PSD", parsed.layers[0].name);
        assert_eq!(section.end(), section.offset());
    }

    fn one_layer_psb_layer_and_mask_body() -> Vec<u8> {
        let mut layer_info = Vec::new();
        layer_info.extend_from_slice(&1_i16.to_be_bytes());
        layer_info.extend_from_slice(&10_i32.to_be_bytes());
        layer_info.extend_from_slice(&20_i32.to_be_bytes());
        layer_info.extend_from_slice(&110_i32.to_be_bytes());
        layer_info.extend_from_slice(&220_i32.to_be_bytes());
        layer_info.extend_from_slice(&2_u16.to_be_bytes());
        layer_info.extend_from_slice(&(-1_i16).to_be_bytes());
        layer_info.extend_from_slice(&2_u64.to_be_bytes());
        layer_info.extend_from_slice(&0_i16.to_be_bytes());
        layer_info.extend_from_slice(&3_u64.to_be_bytes());
        layer_info.extend_from_slice(b"8BIM");
        layer_info.extend_from_slice(b"norm");
        layer_info.push(128);
        layer_info.push(0);
        layer_info.push(0x02);
        layer_info.push(0);
        layer_info.extend_from_slice(&16_u32.to_be_bytes());
        layer_info.extend_from_slice(&0_u32.to_be_bytes());
        layer_info.extend_from_slice(&0_u32.to_be_bytes());
        layer_info.push(4);
        layer_info.extend_from_slice(b"Hero");
        layer_info.extend_from_slice(&[0; 3]);
        layer_info.extend_from_slice(&[0xaa, 0xbb]);
        layer_info.extend_from_slice(&[0xcc, 0xdd, 0xee]);

        let mut body = Vec::new();
        body.extend_from_slice(&(layer_info.len() as u64).to_be_bytes());
        body.extend_from_slice(&layer_info);
        body
    }

    fn normal_layer(name: &str) -> LayerNode {
        LayerNode {
            id: name.to_string(),
            name: name.to_string(),
            visible: true,
            opacity: 255,
            bbox: LayerBounds {
                top: 0,
                left: 0,
                bottom: 1,
                right: 1,
            },
            section_divider: None,
            colors: LayerColors {
                label: None,
                fill: None,
                stroke: None,
                text: None,
            },
            shape: ShapeInfo {
                corner_radius: None,
            },
            children: Vec::new(),
        }
    }

    fn group_layer(name: &str, divider_type: &str) -> LayerNode {
        let mut layer = normal_layer(name);
        layer.section_divider = Some(SectionDivider {
            divider_type: divider_type.to_string(),
            blend_mode: Some("norm".to_string()),
            subtype: Some(0),
        });
        layer
    }

    fn boundary_layer() -> LayerNode {
        group_layer("</Layer group>", "boundingSectionDivider")
    }

    fn layer_names(layers: &[LayerNode]) -> Vec<String> {
        layers.iter().map(|layer| layer.name.clone()).collect()
    }

    fn one_layer_psd_layer_and_mask_body() -> Vec<u8> {
        let mut layer_info = Vec::new();
        layer_info.extend_from_slice(&1_i16.to_be_bytes());
        layer_info.extend_from_slice(&1_i32.to_be_bytes());
        layer_info.extend_from_slice(&2_i32.to_be_bytes());
        layer_info.extend_from_slice(&3_i32.to_be_bytes());
        layer_info.extend_from_slice(&4_i32.to_be_bytes());
        layer_info.extend_from_slice(&1_u16.to_be_bytes());
        layer_info.extend_from_slice(&0_i16.to_be_bytes());
        layer_info.extend_from_slice(&2_u32.to_be_bytes());
        layer_info.extend_from_slice(b"8BIM");
        layer_info.extend_from_slice(b"norm");
        layer_info.push(255);
        layer_info.push(0);
        layer_info.push(0);
        layer_info.push(0);
        layer_info.extend_from_slice(&12_u32.to_be_bytes());
        layer_info.extend_from_slice(&0_u32.to_be_bytes());
        layer_info.extend_from_slice(&0_u32.to_be_bytes());
        layer_info.push(3);
        layer_info.extend_from_slice(b"PSD");
        layer_info.extend_from_slice(&[0xaa, 0xbb]);

        let mut body = Vec::new();
        body.extend_from_slice(&(layer_info.len() as u32).to_be_bytes());
        body.extend_from_slice(&layer_info);
        body
    }

    fn one_layer_psb_with_extra_blocks(blocks: Vec<Vec<u8>>) -> Vec<u8> {
        let mut extra_data = Vec::new();
        extra_data.extend_from_slice(&0_u32.to_be_bytes());
        extra_data.extend_from_slice(&0_u32.to_be_bytes());
        extra_data.push(6);
        extra_data.extend_from_slice(b"Pascal");
        extra_data.push(0);
        for block in blocks {
            extra_data.extend_from_slice(&block);
        }

        let mut layer_info = Vec::new();
        layer_info.extend_from_slice(&1_i16.to_be_bytes());
        layer_info.extend_from_slice(&0_i32.to_be_bytes());
        layer_info.extend_from_slice(&0_i32.to_be_bytes());
        layer_info.extend_from_slice(&10_i32.to_be_bytes());
        layer_info.extend_from_slice(&10_i32.to_be_bytes());
        layer_info.extend_from_slice(&0_u16.to_be_bytes());
        layer_info.extend_from_slice(b"8BIM");
        layer_info.extend_from_slice(b"norm");
        layer_info.push(255);
        layer_info.push(0);
        layer_info.push(0);
        layer_info.push(0);
        layer_info.extend_from_slice(&(extra_data.len() as u32).to_be_bytes());
        layer_info.extend_from_slice(&extra_data);

        let mut body = Vec::new();
        body.extend_from_slice(&(layer_info.len() as u64).to_be_bytes());
        body.extend_from_slice(&layer_info);
        body
    }

    fn additional_info_block(key: &str, data: Vec<u8>) -> Vec<u8> {
        additional_info_block_with_len(key, data, AdditionalInfoLengthSize::Four)
    }

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    enum AdditionalInfoLengthSize {
        Four,
        Eight,
    }

    fn additional_info_block_with_len(
        key: &str,
        data: Vec<u8>,
        length_size: AdditionalInfoLengthSize,
    ) -> Vec<u8> {
        let mut block = Vec::new();
        block.extend_from_slice(b"8BIM");
        block.extend_from_slice(key.as_bytes());
        match length_size {
            AdditionalInfoLengthSize::Four => {
                block.extend_from_slice(&(data.len() as u32).to_be_bytes());
            }
            AdditionalInfoLengthSize::Eight => {
                block.extend_from_slice(&(data.len() as u64).to_be_bytes());
            }
        }
        block.extend_from_slice(&data);
        if data.len() % 2 != 0 {
            block.push(0);
        }
        block
    }

    fn unicode_name_data(name: &str) -> Vec<u8> {
        let code_units: Vec<u16> = name.encode_utf16().collect();
        let mut data = Vec::new();
        data.extend_from_slice(&(code_units.len() as u32).to_be_bytes());
        for code_unit in code_units {
            data.extend_from_slice(&code_unit.to_be_bytes());
        }
        data
    }

    fn section_divider_data(divider_type: u32) -> Vec<u8> {
        let mut data = Vec::new();
        data.extend_from_slice(&divider_type.to_be_bytes());
        data.extend_from_slice(b"8BIM");
        data.extend_from_slice(b"norm");
        data.extend_from_slice(&0_u32.to_be_bytes());
        data
    }

    fn layer_color_data(label_id: u16) -> Vec<u8> {
        let mut data = Vec::new();
        data.extend_from_slice(&label_id.to_be_bytes());
        data.extend_from_slice(&[0; 6]);
        data
    }

    fn descriptor_rgb_data(red: f64, green: f64, blue: f64) -> Vec<u8> {
        let mut data = Vec::new();
        append_descriptor_double(&mut data, b"Rd  ", red);
        append_descriptor_double(&mut data, b"Grn ", green);
        append_descriptor_double(&mut data, b"Bl  ", blue);
        data
    }

    fn radius_data(radius: f64) -> Vec<u8> {
        let mut data = Vec::new();
        append_descriptor_double(&mut data, b"Rds ", radius);
        data
    }

    fn append_descriptor_double(data: &mut Vec<u8>, key: &[u8; 4], value: f64) {
        data.extend_from_slice(key);
        data.extend_from_slice(b"doub");
        data.extend_from_slice(&value.to_be_bytes());
    }
}
