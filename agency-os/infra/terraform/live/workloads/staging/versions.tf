terraform {
  # >= 1.11: S3 native state locking (use_lockfile) is GA. CI pins the exact
  # Terraform image (see README). Kept as a range so OpenTofu stays usable (A11).
  required_version = ">= 1.11.0, < 2.0.0"

  # Partial configuration - supply the rest at init time:
  #   terraform init -backend-config=backend.hcl
  # (copy backend.hcl.example; backend.hcl is git-ignored).
  backend "s3" {}

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.74"
    }
  }
}
