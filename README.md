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

So far the bot receives Slack messages and queues them. Nothing reads the queue yet.

### Prerequisites

- An AWS account.
- [AWS CLI](https://docs.aws.amazon.com/cli/) with `aws login` (or any other credentials Terraform can read).
- [Terraform](https://developer.hashicorp.com/terraform/install) 1.9 or later.
- [Node.js](https://nodejs.org) 24 or later and [pnpm](https://pnpm.io).
- A Slack workspace where you can install apps, with a private channel for bug reports.

### 1. Deploy

Copy the channel ID first: open the channel, click its name, the ID is at the bottom of the panel.

```bash
pnpm install
pnpm build
aws login
cd infra
cp terraform.tfvars.example terraform.tfvars   # then edit it
terraform init
terraform plan
terraform apply
```

AWS then emails a subscription confirmation to `alarm_email`. Accept it, otherwise alarms are not delivered.

Terraform state is kept locally in `infra/` and is ignored by git. Keep that file: without it Terraform no longer knows what it created.

Run `pnpm build` again before each `terraform apply` that should ship code changes.

### 2. Create the Slack app

1. Print the URL: `terraform output -raw slack_request_url`.
2. In [`slack/manifest.yaml`](slack/manifest.yaml), copy the content and replace `REPLACE_WITH_SLACK_REQUEST_URL` with that URL.
3. On [api.slack.com/apps](https://api.slack.com/apps), choose **Create New App**, **From a manifest**, pick your workspace and paste. Slack may say the URL is not verified yet.
4. Store the signing secret (see [Secrets](#secrets)).
5. In the app settings, open **Event Subscriptions** and retry the verification until the URL shows **Verified**.
6. Open **Install App** and install it in your workspace.
7. In your channel, type `/invite @bug-triage-bot`.

To check, post a message in the channel, then count the queued messages (it can take a minute to update):

```bash
aws sqs get-queue-attributes --queue-url "$(terraform output -raw triage_queue_url)" --attribute-names ApproximateNumberOfMessages --region <your-region>
```

### Configuration

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `aws_region` | yes | | Region to deploy into |
| `alarm_email` | yes | | Recipient of failure alarms |
| `slack_channel_id` | yes | | The one channel to watch |
| `name_prefix` | no | `bug-triage-bot` | Prefix for resource names |
| `worker_timeout_seconds` | no | `60` | Consumer timeout, drives the queue visibility timeout |
| `max_receive_count` | no | `3` | Attempts before the dead-letter queue |

### Remove

```bash
cd infra
terraform destroy
```

## Secrets

No secret is stored in this repository or in Terraform state. Secrets are created by hand in SSM Parameter Store as `SecureString` parameters.

In the AWS console, in the region you deployed to, open **Systems Manager**, **Parameter Store**, **Create parameter**. Use tier **Standard**, type **SecureString** and the default KMS key.

| Parameter name | Where to find the value |
|---|---|
| `/<name_prefix>/slack-signing-secret` | Slack app settings, **Basic Information**, **App Credentials**, **Signing Secret** |

A changed secret is picked up within five minutes.

## Development

```bash
pnpm typecheck
pnpm test
pnpm build
```

## Out of scope

Web interface, multiple channels, multiple repositories.

## License

[MIT](LICENSE)
