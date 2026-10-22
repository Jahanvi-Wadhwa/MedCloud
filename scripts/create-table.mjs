// Creates the MedCloud DynamoDB table (on-demand billing, so no capacity to size or pay for idle).
// Usage:  DYNAMODB_TABLE=medcloud AWS_REGION=us-east-1 node scripts/create-table.mjs
// Uses your current AWS credentials (e.g. the AWS Academy lab keys). Safe to re-run.
import {
  CreateTableCommand,
  DescribeTableCommand,
  DynamoDBClient,
  ResourceInUseException,
  waitUntilTableExists,
} from "@aws-sdk/client-dynamodb";

const TableName = process.env.DYNAMODB_TABLE ?? "medcloud";
const region = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? "us-east-1";
const client = new DynamoDBClient({ region, ...(process.env.DYNAMODB_ENDPOINT ? { endpoint: process.env.DYNAMODB_ENDPOINT } : {}) });

try {
  await client.send(
    new CreateTableCommand({
      TableName,
      BillingMode: "PAY_PER_REQUEST",
      AttributeDefinitions: [
        { AttributeName: "pk", AttributeType: "S" },
        { AttributeName: "sk", AttributeType: "S" },
      ],
      KeySchema: [
        { AttributeName: "pk", KeyType: "HASH" },
        { AttributeName: "sk", KeyType: "RANGE" },
      ],
    }),
  );
  await waitUntilTableExists({ client, maxWaitTime: 60 }, { TableName });
  console.log(`Created table "${TableName}" in ${region}.`);
} catch (err) {
  if (err instanceof ResourceInUseException) {
    const { Table } = await client.send(new DescribeTableCommand({ TableName }));
    console.log(`Table "${TableName}" already exists (status ${Table?.TableStatus}). Nothing to do.`);
  } else {
    console.error(`Could not create the table: ${err.name}: ${err.message}`);
    process.exit(1);
  }
}
