/** What PaperTidy calls each annotation type (menus, tooltips, the sidebar). */
const TYPE_NAMES: Record<string, string> = {
  Text: 'Note',
  FreeText: 'Text Box',
  Square: 'Rectangle',
  Circle: 'Ellipse',
  Line: 'Line',
  PolyLine: 'Polyline',
  Polygon: 'Polygon',
  Ink: 'Drawing',
  Highlight: 'Highlight',
  Underline: 'Underline',
  StrikeOut: 'Strikethrough',
  Squiggly: 'Squiggly Underline',
  Stamp: 'Stamp',
  FileAttachment: 'Attached File',
  Caret: 'Insertion Mark',
  Redact: 'Redaction Mark'
}

export function typeName(type: string): string {
  return TYPE_NAMES[type] ?? type
}
