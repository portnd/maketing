provider "aws" {
  region = var.region

  # Hard stop if the credentials resolve to any other account.
  allowed_account_ids = [var.account_id]

  dynamic "assume_role" {
    for_each = var.assume_role_name == null ? [] : [var.assume_role_name]
    content {
      role_arn     = "arn:aws:iam::${var.account_id}:role/${assume_role.value}"
      session_name = "terraform-landing-zone-management-logging"
    }
  }

  default_tags {
    tags = local.tags
  }
}
