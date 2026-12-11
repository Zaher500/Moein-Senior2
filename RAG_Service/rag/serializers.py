from django.conf import settings
from rest_framework import serializers


class RetrieveContextSerializer(serializers.Serializer):
    student_id = serializers.CharField()
    query = serializers.CharField(allow_blank=True)
    course_id = serializers.CharField(required=False, allow_null=True)
    lecture_id = serializers.CharField(required=False, allow_null=True)
    # No default here: an omitted top_k is resolved by RAGService.
    top_k = serializers.IntegerField(
        required=False,
        min_value=1,
    )

    def validate_top_k(self, value: int) -> int:
        # Read at request time so the limit follows runtime settings.
        max_top_k = settings.RAG_MAX_TOP_K

        if value > max_top_k:
            raise serializers.ValidationError(
                f"Ensure this value is less than or equal to {max_top_k}."
            )

        return value


MAX_DELETE_LECTURE_IDS = 500


class DeleteLectureChunksSerializer(serializers.Serializer):
    # UUIDField accepts any UUID spelling; views turn it into str(uuid),
    # the lowercase hyphenated form Course stores in Milvus.
    student_id = serializers.UUIDField()
    lecture_ids = serializers.ListField(
        child=serializers.UUIDField(),
        min_length=1,
        max_length=MAX_DELETE_LECTURE_IDS,
    )


class IngestLectureSerializer(serializers.Serializer):
    lecture_text = serializers.CharField()
    lecture_id = serializers.CharField()
    course_id = serializers.CharField()
    student_id = serializers.CharField()
    source_type = serializers.CharField(
        required=False,
        default="lecture",
    )
