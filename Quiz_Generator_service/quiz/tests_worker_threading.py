from concurrent.futures import ThreadPoolExecutor
from queue import Queue
from threading import Event, get_ident
from unittest.mock import Mock, patch

from django.test import SimpleTestCase

from quiz.management.commands.run_quiz_worker import Command


class WorkerThreadingTests(SimpleTestCase):

    def run_delivery(self, fail=False, channel_open=True):
        command = Command()
        connection = Mock()
        channel = Mock()
        channel.is_open = channel_open

        callbacks = Queue()
        started = Event()
        release = Event()

        io_thread = get_ident()
        generation_threads = []
        settlement_threads = []

        connection.add_callback_threadsafe.side_effect = callbacks.put

        def generate(body):
            generation_threads.append(get_ident())
            started.set()

            if not release.wait(timeout=5):
                raise RuntimeError("Test synchronization timeout")

            if fail:
                raise ValueError("Simulated delivery failure")

        def settle(**kwargs):
            settlement_threads.append(get_ident())

        channel.basic_ack.side_effect = settle
        channel.basic_nack.side_effect = settle

        with patch.object(
            command, "process_message", side_effect=generate
        ) as mock_process, patch(
            "quiz.management.commands.run_quiz_worker.close_old_connections"
        ) as mock_close:

            with ThreadPoolExecutor(max_workers=1) as executor:
                future = executor.submit(
                    command.process_delivery,
                    connection,
                    channel,
                    42,
                    b"test-message",
                )

                try:
                    self.assertTrue(started.wait(timeout=5))
                    self.assertFalse(future.done())
                    self.assertNotEqual(
                        generation_threads[0], io_thread
                    )

                    channel.basic_ack.assert_not_called()
                    channel.basic_nack.assert_not_called()

                finally:
                    release.set()

                future.result(timeout=5)

            mock_process.assert_called_once_with(b"test-message")
            self.assertEqual(mock_close.call_count, 2)

        channel.basic_ack.assert_not_called()
        channel.basic_nack.assert_not_called()

        connection.add_callback_threadsafe.assert_called_once()

        callback = callbacks.get(timeout=5)
        callback()

        if not channel_open:
            channel.basic_ack.assert_not_called()
            channel.basic_nack.assert_not_called()
            self.assertEqual(settlement_threads, [])

        elif fail:
            channel.basic_nack.assert_called_once_with(
                delivery_tag=42,
                requeue=False,
            )
            channel.basic_ack.assert_not_called()
            self.assertEqual(settlement_threads, [io_thread])

        else:
            channel.basic_ack.assert_called_once_with(
                delivery_tag=42
            )
            channel.basic_nack.assert_not_called()
            self.assertEqual(settlement_threads, [io_thread])

    def test_success_ack_on_io_thread(self):
        self.run_delivery()

    def test_failure_nack_on_io_thread(self):
        self.run_delivery(fail=True)

    def test_closed_channel_is_not_acknowledged(self):
        self.run_delivery(channel_open=False)
