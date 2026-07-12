# Canvas Text Box Interaction Design

**Date:** 2026-06-26
**Status:** Approved
**Branch:** stage9-implementation

## Overview

Make text boxes interactive on the canvas preview. Currently text boxes can only be managed through left-panel form inputs. This design adds direct canvas manipulation: placing, editing, and selecting text boxes on the rendered preview.

## Requirements

1. **Drag-to-place / Click-to-place**: With text tool active, drag on canvas to create a sized text box, or click to place a default-sized one
2. **Inline editing**: After placement, show an inline `<textarea>` overlay on the canvas for direct text input
3. **Empty-on-blur deletion**: If focus leaves and content is empty/whitespace-only, remove the text box
4. **Click text to edit**: In text tool mode, click existing text on canvas to enter edit mode
5. **Left panel sync**: When a text box is being edited, the left sidebar switches to show its properties
6. **Disable zoom while editing**: Ctrl+scroll zoom is suppressed when a text box is being edited

## Interaction States

```
                    ┌─────────────────┐
                    │  Normal Mode    │ ← text tool OFF, preview-only
                    │  (default)     │
                    └───────┬─────────┘
                            │ toggle text tool
                            ▼
                    ┌─────────────────┐
                    │  Text Tool Mode │ ← text tool ON, cursor changes
                    │  (idle)        │
                    └───┬───┬───┬─────┘
              click    │   │   │  click existing text
              empty    │   │   └──────────────────────┐
              space    │   │ drag on canvas            │
                       ▼   ▼                           ▼
                    ┌──────────────────────────────────┐
                    │  Editing Mode                    │
                    │  - inline textarea visible       │
                    │  - left panel shows properties   │
                    │  - zoom disabled                 │
                    │  - selection border on canvas    │
                    └──────────────┬───────────────────┘
                                   │ blur
                           ┌───────┴───────┐
                           ▼               ▼
                      text empty       text has content
                           │               │
                           ▼               ▼
                    delete text box    update & return
                                       to Text Tool Mode
```

## Architecture

### New: `src/utils/canvasInteraction.ts`

Canvas interaction utilities — no Vue dependency, pure functions:

```typescript
// Coordinate mapping between screen and canvas
function screenToCanvas(screenX, screenY, canvasRect, scale): { x, y }

// Hit test: which text box is at these canvas coordinates?
function hitTestTextBox(x, y, textBoxes): TextBox | null

// Check if content is visually empty
function isContentEmpty(text: string): boolean
```

### Modified: `src/App.vue`

New reactive state:

```typescript
const textToolActive = ref(false)       // text tool toggle
const editingTextBoxId = ref<string | null>(null)  // currently editing text box
```

New template elements:
- Inline `<textarea>` overlay inside `.preview-stage`, positioned absolutely over the canvas
- Canvas mouse event handlers (`@mousedown`, `@mousemove`, `@mouseup`)

Conditional rendering:
- Left sidebar: when `editingTextBoxId` is set, show only the text box property editor for that text box (hide other sections or scroll to it)
- Zoom: suppress Ctrl+scroll handler when `editingTextBoxId` is not null

### Modified: `src/utils/canvasRenderer.ts`

New function:

```typescript
function drawTextBoxSelectionOverlay(ctx, textBox): void
// Draws: blue dashed border + 4 corner handles (6x6 squares)
```

### Store changes (`src/stores/workspace.ts`)

Minimal. Existing `addTextBox`, `updateTextBox`, `removeTextBox` are sufficient. No new methods needed.

## Coordinate System

Canvas uses CSS `transform: scale(previewScale)` for zoom:

```
canvasX = screenX / previewScale  (relative to canvas element origin)
canvasY = screenY / previewScale
```

The `<textarea>` overlay is positioned with the same scale factor so it aligns with the rendered text.

## Textarea Overlay Positioning

```typescript
const editorStyle = computed(() => ({
  left: `${textBox.x}px`,
  top: `${textBox.y}px`,
  width: `${textBox.width}px`,
  minHeight: `${textBox.height}px`,
  fontSize: `${textBox.style.fontSize}px`,
  fontWeight: textBox.style.bold ? '700' : '400',
  fontStyle: textBox.style.italic ? 'italic' : 'normal',
  fontFamily: textBox.style.fontFamily,
  color: textBox.style.color,
  textAlign: textBox.style.textAlign,
  // Apply same CSS transform scale so it sits correctly on the scaled canvas
  transform: `scale(${previewScale})`,
  transformOrigin: 'top left',
}))
```

## Empty Content Deletion

On textarea `@blur`:

```typescript
function handleEditorBlur() {
  const trimmed = editorText.value.trim()
  if (!trimmed) {
    store.removeTextBox(editingTextBoxId.value!)
  } else {
    store.updateTextBox(editingTextBoxId.value!, { text: trimmed })
  }
  editingTextBoxId.value = null
}
```

## Zoom Suppression

In `handlePreviewWheel`:

```typescript
function handlePreviewWheel(event: WheelEvent) {
  if (editingTextBoxId.value) return  // suppress when editing
  if (!event.ctrlKey) return
  // ... existing zoom logic
}
```

## Left Panel Behavior

When `editingTextBoxId` is set:
- The existing text box editor section (`.text-box-editor`) is always visible
- The editor for that specific text box is shown/highlighted
- Optionally: scroll the panel to the text box section

When `editingTextBoxId` is null:
- Normal panel layout (all config sections visible)

## Selection Visualization on Canvas

When `editingTextBoxId` is set, after each render:
1. The normal text box is drawn as before
2. `drawTextBoxSelectionOverlay()` draws on top:
   - 2px dashed blue border around the text box rect
   - 4 small square handles at corners (6×6px, filled blue)

This overlay is drawn AFTER the main render to sit on top of the text.

## Edge Cases

| Case | Behavior |
|------|----------|
| Text tool ON, drag starts on existing text | Enter edit mode for that text box (drag ignored) |
| Text tool ON, drag outside canvas bounds | Clamp to canvas bounds |
| Text tool OFF, click on canvas | No text interaction (existing behavior) |
| Textarea too small for font size | `minHeight` ensures at least one line visible |
| Multiple text boxes overlapping | Hit test returns top-most (last in array) |
| Undo while editing | Commit edit first, then undo |
| Very small drag (<5px) | Treat as click (place default size) |
| Escape key while editing | Cancel edit, revert text to original, exit edit mode |
