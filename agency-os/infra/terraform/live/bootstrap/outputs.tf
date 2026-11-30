output "state_bucket_name" {
  description = "Use as `bucket` in every backend.hcl."
  value       = module.state_backend.state_bucket_name
}

output "state_kms_key_arn" {
  description = "Use as `kms_key_id` in every backend.hcl."
  value       = module.state_backend.state_kms_key_arn
}
