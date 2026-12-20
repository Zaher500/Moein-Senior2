"""Detect an uploaded file's real type from its leading (magic) bytes.

The client-supplied file name and Content-Type are never trusted.
"""

PDF = "application/pdf"
PNG = "image/png"
JPEG = "image/jpeg"

# (signature, MIME type). Every signature must start at offset 0.
_SIGNATURES = (
    (b"%PDF-", PDF),
    (b"\x89PNG\r\n\x1a\n", PNG),
    (b"\xff\xd8\xff", JPEG),
)

# Number of leading bytes needed to recognise every supported signature.
SIGNATURE_READ_BYTES = max(len(signature) for signature, _ in _SIGNATURES)

EXTENSIONS = {
    PDF: "pdf",
    PNG: "png",
    JPEG: "jpg",
}


def detect_file_type(header: bytes) -> str | None:
    """Return the detected MIME type, or None when the type is unsupported."""
    for signature, mime_type in _SIGNATURES:
        if header.startswith(signature):
            return mime_type
    return None
