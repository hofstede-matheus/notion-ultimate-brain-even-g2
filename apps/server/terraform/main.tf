provider "aws" {
  region = "us-east-1"
}

data "archive_file" "lambda" {
  type        = "zip"
  source_dir  = "${path.module}/../dist-lambda"
  output_path = "${path.module}/dist-lambda.zip"
}

resource "aws_iam_role" "lambda" {
  name = "notion-ultimate-brain-lambda"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Action = "sts:AssumeRole"
        Effect = "Allow"
        Principal = {
          Service = "lambda.amazonaws.com"
        }
      }
    ]
  })
}

resource "aws_iam_role_policy_attachment" "lambda_basic_execution" {
  role       = aws_iam_role.lambda.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_lambda_function" "notion_backend" {
  function_name = "notion-ultimate-brain-backend"

  filename         = data.archive_file.lambda.output_path
  source_code_hash = data.archive_file.lambda.output_base64sha256

  handler       = "index.handler"
  runtime       = "nodejs20.x"
  architectures = ["arm64"]
  memory_size   = 128
  timeout       = 10

  role = aws_iam_role.lambda.arn

  # The only environment variable is the widget-token secret. No logging or
  # verbosity switches, deliberately: the function's logging guarantee is
  # published on the landing page's legal.html — nothing on success, and no user
  # data on failure. A promise that a deploy variable can switch off isn't a
  # promise. If logging needs to change, that's a code change in
  # src/lambda/logger.ts, with tests to argue with.
  environment {
    variables = {
      WIDGET_TOKEN_KEY = var.widget_token_key
    }
  }
}

# Seals the Dashboard widget's tokens (src/widget-token.ts): 32 random bytes,
# base64 (`openssl rand -base64 32`). CI passes the WIDGET_TOKEN_KEY GitHub
# secret as TF_VAR_widget_token_key (.github/workflows/deploy-lambda.yml).
# Empty leaves the widget routes answering 503 rather than failing the deploy. Changing it invalidates every widget token —
# each user's widget recovers the next time they open the app.
variable "widget_token_key" {
  type      = string
  sensitive = true
  default   = ""
}

resource "aws_lambda_function_url" "notion_backend" {
  function_name      = aws_lambda_function.notion_backend.function_name
  authorization_type = "NONE"

  cors {
    allow_origins = ["*"]
    allow_methods = ["GET", "POST", "PATCH", "DELETE"]
    allow_headers = ["content-type", "x-notion-config", "x-notion-token"]
  }
}

resource "aws_lambda_permission" "public_function_url" {
  statement_id           = "AllowPublicFunctionUrlInvoke"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.notion_backend.function_name
  principal              = "*"
  function_url_auth_type = "NONE"
}
