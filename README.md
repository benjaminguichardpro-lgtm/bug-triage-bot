# bug-triage-bot

A Slack bot that triages bug reports. It is a weekend showcase project and is not built yet.

## Flow

1. A message is posted in the Slack `#bugs` channel.
2. An ingress Lambda verifies the Slack signature, queues the message in SQS and answers within 3 seconds.
3. A triage Lambda reads the open GitHub issues, asks an OpenAI model for a draft and likely duplicates, stores the result in DynamoDB and replies in Slack with buttons.
4. Nothing is written to GitHub until someone clicks a button. Only the action Lambda has write access.

Failed messages go to a dead-letter queue with an alarm.

## Stack

TypeScript on AWS Lambda (Node.js 24), Terraform, SQS, DynamoDB, SSM Parameter Store, OpenAI API.

The model call lives in a single module so the provider can be swapped.

## Installation

Only the queues and the dead-letter alarm exist so far.

### Prerequisites

- An AWS account.
- [AWS CLI](https://docs.aws.amazon.com/cli/) with `aws login` (or any other credentials Terraform can read).
- [Terraform](https://developer.hashicorp.com/terraform/install) 1.9 or later.

### Deploy

```bash
aws login
cd infra
cp terraform.tfvars.example terraform.tfvars   # then edit it
terraform init
terraform plan
terraform apply
```

AWS then emails a subscription confirmation to `alarm_email`. Accept it, otherwise alarms are not delivered.

Terraform state is kept locally in `infra/` and is ignored by git. Keep that file: without it Terraform no longer knows what it created.

### Configuration

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `aws_region` | yes | | Region to deploy into |
| `alarm_email` | yes | | Recipient of failure alarms |
| `name_prefix` | no | `bug-triage-bot` | Prefix for resource names |
| `worker_timeout_seconds` | no | `60` | Consumer timeout, drives the queue visibility timeout |
| `max_receive_count` | no | `3` | Attempts before the dead-letter queue |

### Remove

```bash
cd infra
terraform destroy
```

## Secrets

No secret is stored in this repository or in Terraform state. Secrets are created by hand in SSM Parameter Store as `SecureString` parameters. None is needed yet.

## Out of scope

Web interface, multiple channels, multiple repositories.

## License

[MIT](LICENSE)
