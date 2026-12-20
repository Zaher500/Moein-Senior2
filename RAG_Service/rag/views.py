import logging

from pymilvus import MilvusException
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from .permissions import HasInternalServiceKey
from .serializers import (
    DeleteLectureChunksSerializer,
    IngestLectureSerializer,
    RetrieveContextSerializer,
)
from .services.lecture_ingestion_service import LectureIngestionService
from .services.rag_service import RAGService
from .services.vector_store_service import VectorStoreService


logger = logging.getLogger(__name__)


def vector_store_unavailable() -> Response:
    return Response(
        {"error": "vector_store_unavailable"},
        status=status.HTTP_503_SERVICE_UNAVAILABLE,
    )


class HealthCheckView(APIView):
    authentication_classes = []
    permission_classes = []

    def get(self, request):
        return Response(
            {
                "service": "rag",
                "status": "ok",
            }
        )


class RetrieveContextView(APIView):
    authentication_classes = []
    permission_classes = [HasInternalServiceKey]

    def post(self, request):
        serializer = RetrieveContextSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        result = RAGService.retrieve_context(
            student_id=serializer.validated_data["student_id"],
            query=serializer.validated_data["query"],
            course_id=serializer.validated_data.get("course_id"),
            lecture_id=serializer.validated_data.get("lecture_id"),
            top_k=serializer.validated_data.get("top_k"),
        )

        return Response(result, status=status.HTTP_200_OK)


class IngestLectureView(APIView):
    authentication_classes = []
    permission_classes = [HasInternalServiceKey]

    def post(self, request):
        serializer = IngestLectureSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        result = LectureIngestionService.ingest_lecture_text(
            lecture_text=serializer.validated_data["lecture_text"],
            lecture_id=serializer.validated_data["lecture_id"],
            course_id=serializer.validated_data["course_id"],
            student_id=serializer.validated_data["student_id"],
            source_type=serializer.validated_data["source_type"],
        )

        return Response(result, status=status.HTTP_201_CREATED)


class DeleteLectureChunksView(APIView):
    authentication_classes = []
    permission_classes = [HasInternalServiceKey]

    def post(self, request):
        serializer = DeleteLectureChunksSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        # str(uuid) is the lowercase hyphenated form stored in Milvus.
        student_id = str(serializer.validated_data["student_id"])
        lecture_ids = list(dict.fromkeys(
            str(lecture_id)
            for lecture_id in serializer.validated_data["lecture_ids"]
        ))

        try:
            deleted_count = VectorStoreService.delete_lecture_chunks(
                student_id=student_id,
                lecture_ids=lecture_ids,
            )
        except MilvusException:
            logger.exception("Deleting lecture chunks from Milvus failed.")
            return vector_store_unavailable()

        return Response(
            {"deleted_count": deleted_count, "lecture_ids": lecture_ids},
            status=status.HTTP_200_OK,
        )


class ListLecturesView(APIView):
    authentication_classes = []
    permission_classes = [HasInternalServiceKey]

    def get(self, request):
        try:
            lectures = VectorStoreService.list_lectures()
        except MilvusException:
            logger.exception("Listing lectures from Milvus failed.")
            return vector_store_unavailable()

        return Response({"lectures": lectures}, status=status.HTTP_200_OK)
