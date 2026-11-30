output "management_guardduty_detector_id" {
  description = "GuardDuty detector ID in the management account."
  value       = aws_guardduty_detector.management.id
}
