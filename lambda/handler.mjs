// RestEasy Farm - AWS Lambda handler.
// build-lambda.ps1 puts js/logic.js on top of this file to make lambda/index.mjs,
// so the server uses exactly the same rules as the browser.

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE = process.env.TABLE_NAME || 'resteasy-farm';

async function load(farmId) {
  const r = await db.send(new GetCommand({ TableName: TABLE, Key: { farmId: farmId } }));
  if (!r.Item) return { state: emptyState(), version: 0 };
  return { state: Object.assign(emptyState(), r.Item.state), version: r.Item.version };
}

// Save only if nobody else saved in between (otherwise the caller tries again).
async function save(farmId, state, version) {
  const params = {
    TableName: TABLE,
    Item: { farmId: farmId, state: state, version: version + 1 }
  };
  if (version) {
    params.ConditionExpression = 'version = :v';
    params.ExpressionAttributeValues = { ':v': version };
  } else {
    params.ConditionExpression = 'attribute_not_exists(farmId)';
  }
  await db.send(new PutCommand(params));
}

function reply(code, obj) {
  return {
    statusCode: code,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(obj)
  };
}

export const handler = async (event) => {
  const method = (event.requestContext && event.requestContext.http && event.requestContext.http.method) || 'GET';
  const farmId = String((event.queryStringParameters || {}).farm || '').trim();
  if (!/^[A-Za-z0-9-]{3,40}$/.test(farmId)) return reply(400, { error: 'Missing or bad farm code' });

  let body = {};
  if (method === 'POST') {
    try {
      const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString() : event.body;
      body = JSON.parse(raw || '{}');
    } catch (e) {
      return reply(400, { error: 'Bad request' });
    }
    if (!ACTIONS[body.action]) return reply(400, { error: 'Unknown action' });
  } else if (method !== 'GET') {
    return reply(405, { error: 'Use GET or POST' });
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    const loaded = await load(farmId);
    const state = loaded.state;
    const now = Date.now();
    let changed;
    if (method === 'POST') {
      runAction(state, body.action, body, now);
      changed = true;
    } else {
      changed = tick(state, now);       // reading also moves finished fields on
    }
    if (!changed) return reply(200, { state: state, now: now });
    try {
      await save(farmId, state, loaded.version);
      return reply(200, { state: state, now: now });
    } catch (e) {
      if (e.name !== 'ConditionalCheckFailedException') throw e;
      // someone else saved first: load again and retry
    }
  }
  return reply(409, { error: 'Busy, please try again' });
};
