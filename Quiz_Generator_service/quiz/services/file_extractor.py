import os

import PyPDF2
from docx import Document

from .generation_errors import (
    UnsupportedFileError,
    FileExtractionError,
)


def extract_text_from_file(file_obj, filename):
    text = ""
    ext = os.path.splitext(filename)[1].lower()

    if ext not in (".pdf", ".docx", ".doc"):
        raise UnsupportedFileError(
            f"Unsupported file format: {ext}"
        )

    try:
        if ext == ".pdf":
            reader = PyPDF2.PdfReader(file_obj)

            for page in reader.pages:
                page_text = page.extract_text()

                if page_text:
                    text += page_text + "\n"

        else:
            doc = Document(file_obj)

            for para in doc.paragraphs:
                text += para.text + "\n"

    except Exception as exc:
        raise FileExtractionError(
            "File extraction failed"
        ) from exc

    return text.strip()
