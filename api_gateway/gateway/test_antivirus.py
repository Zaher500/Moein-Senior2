from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, override_settings

from gateway.antivirus import scan_file


@override_settings(VIRUSTOTAL_API_KEY="test-key")
class AntivirusTests(SimpleTestCase):

    @patch("gateway.antivirus.time.sleep")
    @patch("gateway.antivirus.requests.get")
    @patch("gateway.antivirus.requests.post")
    def test_scan_file(self, mock_post, mock_get, mock_sleep):
        mock_post.return_value.status_code = 200
        mock_post.return_value.json.return_value = {
            "data": {"id": "test-analysis-id"}
        }

        mock_get.return_value.status_code = 200

        for malicious, suspicious, expected in [
            (0, 0, None),
            (1, 0, "MALICIOUS_FILE"),
            (0, 1, "SUSPICIOUS_FILE"),
        ]:
            with self.subTest(
                malicious=malicious,
                suspicious=suspicious,
            ):
                mock_get.return_value.json.return_value = {
                    "data": {
                        "attributes": {
                            "status": "completed",
                            "stats": {
                                "malicious": malicious,
                                "suspicious": suspicious,
                                "undetected": 60,
                            },
                        }
                    }
                }

                file = SimpleUploadedFile(
                    "test.pdf", b"%PDF-1.4"
                )

                self.assertEqual(scan_file(file), expected)



import os
import runpy
from pathlib import Path
from unittest.mock import Mock

from django.http import JsonResponse
from django.test import RequestFactory

from gateway.middleware.antivirus import AntivirusMiddleware
from gateway.middleware.file_validation import FileValidationMiddleware


@patch("gateway.antivirus.time.sleep")
@patch("gateway.antivirus.requests.get")
@patch("gateway.antivirus.requests.post")
class AntivirusSwitchTests(SimpleTestCase):

    def upload(self, content):
        router = Mock(return_value=JsonResponse({}, status=202))

        middleware = FileValidationMiddleware(
            AntivirusMiddleware(router)
        )

        request = RequestFactory().post(
            "/api/quiz/generate/file/",
            {"file": SimpleUploadedFile("test.pdf", content)},
        )

        return middleware(request), router

    # The key is set, so a scan that still ran would call requests.
    @override_settings(
        ANTIVIRUS_ENABLED=False, VIRUSTOTAL_API_KEY="test-key"
    )
    def test_scan_off_forwards_without_outside_request(
        self, mock_post, mock_get, mock_sleep
    ):
        response, router = self.upload(b"%PDF-1.4")

        self.assertEqual(response.status_code, 202)
        router.assert_called_once()
        mock_post.assert_not_called()
        mock_get.assert_not_called()

    @override_settings(
        ANTIVIRUS_ENABLED=False, VIRUSTOTAL_API_KEY="test-key"
    )
    def test_scan_off_still_refuses_wrong_type(
        self, mock_post, mock_get, mock_sleep
    ):
        response, router = self.upload(b"invalid")

        self.assertEqual(response.status_code, 415)
        router.assert_not_called()
        mock_post.assert_not_called()
        mock_get.assert_not_called()

    @override_settings(ANTIVIRUS_ENABLED=True, VIRUSTOTAL_API_KEY="")
    def test_scan_on_without_key_refuses_upload(
        self, mock_post, mock_get, mock_sleep
    ):
        response, router = self.upload(b"%PDF-1.4")

        self.assertEqual(response.status_code, 503)
        router.assert_not_called()
        mock_post.assert_not_called()
        mock_get.assert_not_called()


class AntivirusSettingTests(SimpleTestCase):

    def test_only_explicit_values_turn_scan_on(self):
        settings_path = str(Path(__file__).with_name("settings.py"))

        for value, expected in [
            (None, False),
            ("", False),
            ("false", False),
            ("0", False),
            ("on", False),
            ("true", True),
            ("TRUE", True),
            ("1", True),
            ("yes", True),
        ]:
            with self.subTest(value=value), patch.dict(os.environ):
                os.environ.pop("ANTIVIRUS_ENABLED", None)

                if value is not None:
                    os.environ["ANTIVIRUS_ENABLED"] = value

                # Runs a fresh copy; the active settings are untouched.
                loaded = runpy.run_path(settings_path)

                self.assertIs(loaded["ANTIVIRUS_ENABLED"], expected)


@override_settings(ANTIVIRUS_ENABLED=True)
class AntivirusMiddlewareTests(SimpleTestCase):

    @patch("gateway.middleware.antivirus.scan_file")
    def test_upload_protection(self, mock_scan):
        cases = [
            (b"invalid", None, 415),
            (b"%PDF-1.4", None, 202),
            (b"%PDF-1.4", "MALICIOUS_FILE", 422),
            (b"%PDF-1.4", "SUSPICIOUS_FILE", 422),
            (b"%PDF-1.4", "ANTIVIRUS_TIMEOUT", 504),
            (b"%PDF-1.4", "ANTIVIRUS_UNAVAILABLE", 503),
        ]

        for content, reason, expected_status in cases:
            with self.subTest(reason=reason, status=expected_status):
                mock_scan.reset_mock()
                mock_scan.return_value = reason

                router = Mock(
                    return_value=JsonResponse({}, status=202)
                )

                middleware = FileValidationMiddleware(
                    AntivirusMiddleware(router)
                )

                request = RequestFactory().post(
                    "/api/quiz/generate/file/",
                    {
                        "file": SimpleUploadedFile(
                            "test.pdf", content
                        )
                    },
                )

                response = middleware(request)

                self.assertEqual(
                    response.status_code, expected_status
                )

                if expected_status == 415:
                    mock_scan.assert_not_called()
                else:
                    mock_scan.assert_called_once()

                if expected_status == 202:
                    router.assert_called_once()
                else:
                    router.assert_not_called()