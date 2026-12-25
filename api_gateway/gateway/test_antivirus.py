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



from unittest.mock import Mock

from django.http import JsonResponse
from django.test import RequestFactory

from gateway.middleware.antivirus import AntivirusMiddleware
from gateway.middleware.file_validation import FileValidationMiddleware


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