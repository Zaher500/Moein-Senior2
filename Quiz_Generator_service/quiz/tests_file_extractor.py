from io import BytesIO
from unittest.mock import patch, Mock

from django.test import SimpleTestCase
from docx import Document
from PIL import Image
from pptx import Presentation
from pptx.util import Inches

from quiz.services.file_extractor import extract_text_from_file
from quiz.services.generation_errors import (
    UnsupportedFileError,
    FileExtractionError,
)


def to_buffer(document):
    buffer = BytesIO()
    document.save(buffer)
    buffer.seek(0)
    return buffer


class FileExtractorTests(SimpleTestCase):

    def test_pptx_extracts_content_in_slide_order(self):
        presentation = Presentation()

        slide = presentation.slides.add_slide(
            presentation.slide_layouts[5]
        )
        slide.shapes.title.text = "First slide title"

        textbox = slide.shapes.add_textbox(
            Inches(1), Inches(1), Inches(3), Inches(1)
        )
        textbox.text_frame.text = "Textbox content"

        group = slide.shapes.add_group_shape()
        grouped_textbox = group.shapes.add_textbox(
            Inches(1), Inches(2), Inches(3), Inches(1)
        )
        grouped_textbox.text_frame.text = "Grouped content"

        table = slide.shapes.add_table(
            1, 2,
            Inches(1), Inches(3), Inches(4), Inches(1)
        ).table

        table.cell(0, 0).text = "Concept"
        table.cell(0, 1).text = "Definition"

        slide.notes_slide.notes_text_frame.text = (
            "Speaker notes"
        )

        second_slide = presentation.slides.add_slide(
            presentation.slide_layouts[5]
        )
        second_slide.shapes.title.text = "Second slide title"

        text = extract_text_from_file(
            to_buffer(presentation),
            "lecture.PPTX",
        )

        expected = [
            "First slide title",
            "Textbox content",
            "Grouped content",
            "Concept | Definition",
            "Speaker notes",
            "Second slide title",
        ]

        for value in expected:
            self.assertIn(value, text)

        positions = [text.index(value) for value in expected]
        self.assertEqual(positions, sorted(positions))

    def test_image_only_pptx_returns_empty_text(self):
        presentation = Presentation()
        slide = presentation.slides.add_slide(
            presentation.slide_layouts[6]
        )

        image = BytesIO()
        Image.new("RGB", (20, 20), "white").save(
            image, format="PNG"
        )
        image.seek(0)

        slide.shapes.add_picture(
            image, Inches(1), Inches(1)
        )

        text = extract_text_from_file(
            to_buffer(presentation),
            "images.pptx",
        )

        self.assertEqual(text, "")

    def test_docx_preserves_paragraph_and_table_order(self):
        document = Document()
        document.add_paragraph("Before table")

        table = document.add_table(rows=2, cols=2)
        table.cell(0, 0).text = "Term"
        table.cell(0, 1).text = "Meaning"

        merged = table.cell(1, 0).merge(table.cell(1, 1))
        merged.text = "Merged content"

        document.add_paragraph("After table")

        text = extract_text_from_file(
            to_buffer(document),
            "lecture.docx",
        )

        self.assertIn("Term | Meaning", text)
        self.assertEqual(text.count("Merged content"), 1)

        self.assertLess(
            text.index("Before table"),
            text.index("Term | Meaning"),
        )
        self.assertLess(
            text.index("Term | Meaning"),
            text.index("After table"),
        )

    @patch("quiz.services.file_extractor.PyPDF2.PdfReader")
    def test_pdf_extraction_preserves_page_order(self, reader):
        reader.return_value.pages = [
            Mock(**{"extract_text.return_value": "Page one"}),
            Mock(**{"extract_text.return_value": "Page two"}),
        ]

        text = extract_text_from_file(
            BytesIO(), "lecture.pdf"
        )

        self.assertEqual(text, "Page one\nPage two")

    def test_legacy_doc_is_unsupported(self):
        with self.assertRaises(UnsupportedFileError):
            extract_text_from_file(
                BytesIO(), "legacy.doc"
            )

    def test_invalid_pptx_raises_extraction_error(self):
        with self.assertRaises(FileExtractionError):
            extract_text_from_file(
                BytesIO(b"invalid file content"),
                "invalid.pptx",
            )
