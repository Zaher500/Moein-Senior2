from datetime import datetime, timezone

from django.conf import settings
from pymongo import MongoClient,ReturnDocument


client = MongoClient(settings.MONGO_URI)
db = client[settings.MONGO_DB_NAME]
collection = db[settings.MONGO_STT_COLLECTION]


def utc_now():
    return datetime.now(timezone.utc)


def create_stt_job(job_id, student_id, user_id, original_file_name, local_file_path):
    doc = {
        "job_id": job_id,
        "student_id": student_id,
        "user_id": user_id,
        "original_file_name": original_file_name,
        "local_file_path": local_file_path,
        "status": "queued",
        "raw_transcript": "",
        "cleaned_transcript": "",
        "error_message": "",

        # Summary
        "summary": "",
        "summary_status": "not_started",
        "summary_error_message": "",
        "summary_updated_at": None,

        "created_at": utc_now(),
        "updated_at": utc_now(),
    }
    collection.insert_one(doc)


def update_job_status(job_id: str, status: str, error_message: str = ""):
   result= collection.update_one(
        {"job_id": job_id,"status": {"$ne": "completed"},"deletion_pending": {"$ne": True},},
        {
            "$set": {
                "status": status,
                "error_message": error_message,
                "updated_at": utc_now(),
            }
        },
    )
   return result.matched_count == 1


def save_job_result(job_id: str, raw_transcript: str, cleaned_transcript: str):
    collection.update_one(
        {"job_id": job_id,"status": {"$ne": "completed"},"deletion_pending": {"$ne": True},},
        {
            "$set": {
                "status": "completed",
                "raw_transcript": raw_transcript,
                "cleaned_transcript": cleaned_transcript,
                "error_message": "",
                "updated_at": utc_now(),
            }
        },
    )


def mark_job_failed(job_id: str, error_message: str):
    collection.update_one(
        {"job_id": job_id,"status": {"$ne": "completed"},"deletion_pending": {"$ne": True},},
        {
            "$set": {
                "status": "failed",
                "error_message": error_message,
                "updated_at": utc_now(),
            }
        },
    )


def get_job_by_id(job_id: str, student_id: str):
    return collection.find_one(
        {"job_id": job_id, "student_id": student_id},
        {"_id": 0} 
    )





def update_summary_status(
    job_id: str,
    status: str,
    error_message: str = "",
):
   result= collection.update_one(
        {"job_id": job_id, "summary_status": {"$ne": "completed"},"deletion_pending": {"$ne": True},},
        {
            "$set": {
                "summary_status": status,
                "summary_error_message": error_message,
                "summary_updated_at": utc_now(),
                "updated_at": utc_now(),
            }
        },
    )
   return result.matched_count == 1

def save_summary_result(
    job_id: str,
    summary: str,
):
    collection.update_one(
        {"job_id": job_id, "summary_status": {"$ne": "completed"},"deletion_pending": {"$ne": True},},
        {
            "$set": {
                "summary": summary,
                "summary_status": "completed",
                "summary_error_message": "",
                "summary_updated_at": utc_now(),
                "updated_at": utc_now(),
            }
        },
    )


def mark_summary_failed(
    job_id: str,
    error_message: str,
):
    collection.update_one(
        {"job_id": job_id, "summary_status": {"$ne": "completed"},"deletion_pending": {"$ne": True},},
        {
            "$set": {
                "summary_status": "failed",
                "summary_error_message": error_message,
                "summary_updated_at": utc_now(),
                "updated_at": utc_now(),
            }
        },
    )


def get_job_for_summary(
    job_id: str,
):
    return collection.find_one(
        {"job_id": job_id},
        {
            "_id": 0,
            "job_id": 1,
            "student_id": 1,
            "user_id": 1,
            "cleaned_transcript": 1,
            "summary": 1,
            "summary_status": 1,
            "deletion_pending": 1,
        },
    )



def get_summary_by_job_id(job_id: str, student_id: str):
    return collection.find_one(
        {
            "job_id": job_id,
            "student_id": student_id,
        },
        {
            "_id": 0,
            "job_id": 1,
            "status": 1,
            "summary": 1,
            "summary_status": 1,
            "summary_error_message": 1,
            "summary_updated_at": 1,
        },
    )



def get_jobs_by_student(student_id: str):

    jobs = collection.find(
        {"student_id": student_id},
        {
            "_id": 0,
            "job_id": 1,
            "original_file_name": 1,
            "status": 1,
            "summary_status": 1,
            "created_at": 1,
        },
    ).sort("created_at", -1)

    return list(jobs)



def mark_job_for_deletion(job_id: str, student_id: str):

    return collection.find_one_and_update(
        {
            "job_id": job_id,
            "student_id": student_id,

            "$or": [
                {
                    "status": "completed",
                    "summary_status": {
                        "$in": ["completed", "failed"]
                    },
                },
                {
                    "status": "failed",
                    "summary_status": {
                        "$in": [
                            "not_started",
                            "failed",
                            "completed",
                        ]
                    },
                },
            ],
        },
        {
            "$set": {
                "deletion_pending": True,
                "updated_at": utc_now(),
            }
        },
        {
            "_id": 0,
            "job_id": 1,
            "local_file_path": 1,
        },
        return_document=ReturnDocument.AFTER,
    )


def delete_stt_job(job_id: str, student_id: str):

    result = collection.delete_one(
        {
            "job_id": job_id,
            "student_id": student_id,
            "deletion_pending": True,
        }
    )

    return result.deleted_count == 1