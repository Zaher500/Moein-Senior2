import os

import PyPDF2
from docx import Document
from docx.oxml.ns import qn
from docx.table import Table
from docx.text.paragraph import Paragraph
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE

from .generation_errors import (
    UnsupportedFileError,
    FileExtractionError,
)


def _extract_pdf(file_obj):
    parts = []

    for page in PyPDF2.PdfReader(file_obj).pages:
        text = page.extract_text()

        if text:
            parts.append(text)

    return "\n".join(parts)


def _extract_docx_blocks(element, parent):
    parts = []

    for child in element.iterchildren():
        if child.tag == qn("w:p"):
            text = Paragraph(child, parent).text.strip()

            if text:
                parts.append(text)

        elif child.tag == qn("w:tbl"):
            parts.extend(
                _extract_docx_table(Table(child, parent))
            )

    return parts


def _extract_docx_table(table):
    parts = []
    seen_cells = set()

    for row in table.rows:
        cells = []

        for cell in row.cells:
            if cell._tc in seen_cells:
                continue

            seen_cells.add(cell._tc)

            text = "\n".join(
                _extract_docx_blocks(cell._tc, cell)
            )

            cells.append(text)

        if any(cells):
            parts.append(" | ".join(cells))

    return parts


def _extract_docx(file_obj):
    document = Document(file_obj)

    return "\n".join(
        _extract_docx_blocks(
            document.element.body,
            document,
        )
    )


def _extract_pptx_shape(shape):
    parts = []

    if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
        for child in shape.shapes:
            parts.extend(_extract_pptx_shape(child))

        return parts

    if shape.has_text_frame:
        text = shape.text_frame.text.strip()

        if text:
            parts.append(text)

    if shape.has_table:
        for row in shape.table.rows:
            cells = [
                cell.text.strip()
                for cell in row.cells
                if not cell.is_spanned
            ]

            if any(cells):
                parts.append(" | ".join(cells))

    return parts


def _extract_pptx(file_obj):
    presentation = Presentation(file_obj)
    slides = []

    for slide in presentation.slides:
        parts = []

        for shape in slide.shapes:
            parts.extend(_extract_pptx_shape(shape))

        if slide.has_notes_slide:
            notes = slide.notes_slide.notes_text_frame

            if notes is not None and notes.text.strip():
                parts.append(notes.text.strip())

        if parts:
            slides.append("\n".join(parts))

    return "\n\n".join(slides)


def extract_text_from_file(file_obj, filename):
    ext = os.path.splitext(filename)[1].lower()

    if ext not in (".pdf", ".docx", ".pptx"):
        raise UnsupportedFileError(
            f"Unsupported file format: {ext}"
        )

    try:
        if ext == ".pdf":
            text = _extract_pdf(file_obj)

        elif ext == ".docx":
            text = _extract_docx(file_obj)

        else:
            text = _extract_pptx(file_obj)

    except Exception as exc:
        raise FileExtractionError(
            "File extraction failed"
        ) from exc

    return text.strip()
