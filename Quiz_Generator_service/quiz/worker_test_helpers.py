from concurrent.futures import Future


class InlineExecutor:
    """Execute worker tasks synchronously in unit tests."""

    def __init__(self, *args, **kwargs):
        self.closed = False

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        self.closed = True
        return False

    def submit(self, fn, *args, **kwargs):
        future = Future()

        try:
            future.set_result(fn(*args, **kwargs))
        except Exception as exc:
            future.set_exception(exc)
            raise

        return future
