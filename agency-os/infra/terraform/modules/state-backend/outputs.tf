output "state_bucket_name" {
  description = "Bucket to put in every root's backend.hcl."
  value       = aws_s3_bucket.state.id
}

output "state_kms_key_arn" {
  description = "KMS key to put in every root's backend.hcl (kms_key_id)."
  value       = module.kms.key_arn
}

output "access_log_bucket_name" {
  description = "Server access log bucket for the state bucket."
  value       = module.access_logs.bucket_name
}
