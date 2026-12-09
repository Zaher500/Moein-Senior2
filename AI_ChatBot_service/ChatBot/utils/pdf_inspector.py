import multiprocessing

from pypdf import PdfReader

# Rejection reasons, stored as-is in ChatAttachment.processing_step.
REASON_ENCRYPTED = "encrypted"
REASON_CORRUPTED = "corrupted"
REASON_CHECK_TIMEOUT = "check_timeout"


class PdfRejected(Exception):
    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


# Open the PDF and return its page count. Runs inside a child process.
# A PDF protected only by an owner password opens with an empty password and is
# accepted; one that needs a password to open is rejected as encrypted.
def read_page_count(path: str) -> int:
    try:
        reader = PdfReader(path)
        if reader.is_encrypted and not reader.decrypt(""):
            raise PdfRejected(REASON_ENCRYPTED)
        page_count = len(reader.pages)
    except PdfRejected:
        raise
    except Exception:
        # pypdf raises many exception types on damaged files.
        raise PdfRejected(REASON_CORRUPTED)

    if page_count < 1:
        raise PdfRejected(REASON_CORRUPTED)
    return page_count


# Run read_page_count in a separate process with a time limit. A process (not a
# thread) is used because a stuck process can be killed; a stuck thread cannot.
def inspect_pdf(path, timeout_seconds: int) -> int:
    pool = multiprocessing.get_context("spawn").Pool(processes=1)
    try:
        result = pool.apply_async(read_page_count, (str(path),))
        return result.get(timeout=timeout_seconds)
    except multiprocessing.TimeoutError:
        raise PdfRejected(REASON_CHECK_TIMEOUT)
    finally:
        pool.terminate()
        pool.join()
