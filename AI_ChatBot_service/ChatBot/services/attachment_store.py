from pathlib import Path


class LocalAttachmentStore:
    """Saves chat attachments on local disk, in a folder that is never served by URL.

    Layout: <root>/<student_id>/<session_id>/<attachment_id>.<extension>
    """

    def __init__(self, root):
        self.root = Path(root)

    def save(self, *, student_id, session_id, attachment_id, extension, uploaded_file) -> str:
        # Built only from UUIDs and the detected extension; the client's file name is never used.
        storage_path = f"{student_id}/{session_id}/{attachment_id}.{extension}"
        full_path = self.root / storage_path
        full_path.parent.mkdir(parents=True, exist_ok=True)

        try:
            with open(full_path, "wb") as destination:
                for chunk in uploaded_file.chunks():
                    destination.write(chunk)
        except Exception:
            full_path.unlink(missing_ok=True)
            raise

        return storage_path

    def delete(self, storage_path: str) -> None:
        (self.root / storage_path).unlink(missing_ok=True)
