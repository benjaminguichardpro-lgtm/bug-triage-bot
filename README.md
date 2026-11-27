# bug-triage-bot

A Slack bot that triages bug reports. It is a weekend showcase project and is not built yet.

## Flow

1. A message is posted in the Slack `#bugs` channel.
2. An ingress Lambda verifies the Slack signature, queues the message in SQS and answers within 3 seconds.
3. A triage Lambda reads the open GitHub issues, asks an OpenAI model for a draft and likely duplicates, stores the result in DynamoDB and replies in Slack with buttons.
4. Nothing is written to GitHub until someone clicks a button. Only the action Lambda has write access.

Failed messages go to a dead-letter queue with an alarm.

## Stack

TypeScript on AWS Lambda (Node.js 24), Terraform, SQS, DynamoDB, SSM Parameter Store, region `eu-north-1`.

The model call lives in a single module so the provider can be swapped.

## Secrets

No secret is stored in this repository or in Terraform state. Secrets are created by hand in SSM Parameter Store as `SecureString` parameters.

## Out of scope

Web interface, multiple channels, multiple repositories.
