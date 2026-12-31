import logging
import threading
import uuid

from pathlib import Path

from django.conf import settings
from django.db import close_old_connections
from rest_framework.response import Response

from .models import Lecture
from .serializers import LectureCreateSerializer
from .services.rag_client import send_for_rag_ingestion
from .services.summarization_client import (
    send_for_summarization,
)
from .utils.document_processing.pipeline import (
    process_document_for_summarization,
)
from .views import (
    _lecture_exists,
    _delete_rag_chunks_best_effort,
)


logger = logging.getLogger(__name__)


def process_admin_lecture(
    lecture_id,
    course_id,
    student_id,
    user_id,
    username,
    file_path,
):
    close_old_connections()

    try:
        extracted_text = process_document_for_summarization(
            str(file_path)
        )

        if not extracted_text or not extracted_text.strip():
            raise ValueError("No content extracted")

        if not _lecture_exists(lecture_id):
            return

        try:
            send_for_rag_ingestion(
                lecture_id=lecture_id,
                course_id=course_id,
                student_id=student_id,
                text=extracted_text,
                source_type="lecture",
            )
        except Exception:
            logger.exception("RAG ingestion failed")

        if not _lecture_exists(lecture_id):
            _delete_rag_chunks_best_effort(
                student_id,
                [lecture_id],
            )
            return

        send_for_summarization(
            lecture_id=lecture_id,
            text=extracted_text,
            student_id=student_id,
            user_id=user_id,
            username=username,
        )

    except Exception:
        logger.exception("Lecture processing failed")

        Lecture.objects.filter(
            lecture_id=lecture_id
        ).update(summary_status="FAILED")

    finally:
        close_old_connections()


def create_admin_lecture(request, course, student_info):
    serializer = LectureCreateSerializer(
        data=request.data
    )

    if not serializer.is_valid():
        return None, Response(
            serializer.errors,
            status=400,
        )

    uploaded_files = request.FILES.getlist("file")

    if len(uploaded_files) != 1:
        return None, Response(
            {"error": "Exactly one file is required"},
            status=400,
        )

    uploaded_file = uploaded_files[0]

    extension = Path(
        uploaded_file.name
    ).suffix.lower()

    if (
        uploaded_file.size == 0
        or extension not in {".pdf", ".docx", ".pptx"}
    ):
        return None, Response(
            {"error": "Invalid file"},
            status=400,
        )

    student_id = str(course.student_id)
    course_id = str(course.course_id)

    media_root = Path(settings.MEDIA_ROOT).resolve()

    upload_dir = (
        media_root / student_id / course_id
    ).resolve()

    if media_root not in upload_dir.parents:
        return None, Response(
            {"error": "Invalid upload directory"},
            status=500,
        )

    filename = f"{uuid.uuid4()}{extension}"
    file_path = upload_dir / filename

    file_created = False

    try:
        upload_dir.mkdir(
            parents=True,
            exist_ok=True,
        )

        with file_path.open("xb") as destination:
            file_created = True

            for chunk in uploaded_file.chunks():
                destination.write(chunk)

        lecture = Lecture.objects.create(
            student_id=course.student_id,
            course_id=course,
            lecture_name=serializer.validated_data[
                "lecture_name"
            ],
            file_name=filename,
            summary_status="PROCESSING",
        )

    except Exception:
        logger.exception("Admin lecture upload failed")

        if file_created:
            try:
                file_path.unlink(missing_ok=True)
            except OSError:
                logger.exception("File cleanup failed")

        return None, Response(
            {"error": "Lecture upload failed"},
            status=500,
        )

    try:
        threading.Thread(
            target=process_admin_lecture,
            kwargs={
                "lecture_id": lecture.lecture_id,
                "course_id": course_id,
                "student_id": student_id,
                "user_id": student_info["user_id"],
                "username": student_info["username"],
                "file_path": file_path,
            },
            daemon=True,
        ).start()

    except Exception:
        logger.exception("Lecture processing could not start")

        lecture.summary_status = "FAILED"
        lecture.save(update_fields=["summary_status"])

    return lecture, None