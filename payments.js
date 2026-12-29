const crypto = require('crypto');
const https = require('https');

function httpsPost(url, body, headers) {
  return new Promise((resolve, reject) => {
    const request = https.request(url, {
      method: 'POST',
      headers
    }, (response) => {
      let responseBody = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        responseBody += chunk;
      });
      response.on('end', () => {
        let data;
        try {
          data = JSON.parse(responseBody);
        } catch (error) {
          reject(new Error(`Payment gateway returned invalid JSON (${response.statusCode}).`));
          return;
        }
        if (response.statusCode < 200 || response.statusCode >= 300) {
          reject(new Error(data.error && data.error.message ? data.error.message : `Payment gateway returned ${response.statusCode}.`));
          return;
        }
        resolve(data);
      });
    });

    request.setTimeout(15000, () => request.destroy(new Error('Payment gateway request timed out.')));
    request.on('error', reject);
    request.end(body);
  });
}

function providerName() {
  const provider = String(process.env.PAYMENT_PROVIDER || 'sandbox').trim().toLowerCase();
  if (provider !== 'sandbox' && provider !== 'stripe') {
    throw new Error(`Unsupported PAYMENT_PROVIDER "${provider}". Use sandbox or stripe.`);
  }
  return provider;
}

function validateConfiguration() {
  const provider = providerName();
//  if (process.env.NODE_ENV === 'production' && provider === 'sandbox') {
 //   throw new Error('Sandbox checkout is disabled in production; configure a real payment provider.');
 // }
  if (provider === 'stripe') {
    if (!String(process.env.STRIPE_SECRET_KEY || '').trim()) {
      throw new Error('STRIPE_SECRET_KEY is required when PAYMENT_PROVIDER=stripe.');
    }
    if (!String(process.env.STRIPE_WEBHOOK_SECRET || '').trim()) {
      throw new Error('STRIPE_WEBHOOK_SECRET is required when PAYMENT_PROVIDER=stripe.');
    }
  }
  const storefrontUrl = String(process.env.STOREFRONT_URL || 'http://localhost:3000');
  let parsedUrl;
  try {
    parsedUrl = new URL(storefrontUrl);
  } catch (error) {
    throw new Error('STOREFRONT_URL must be an absolute HTTP or HTTPS URL.');
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error('STOREFRONT_URL must use HTTP or HTTPS.');
  }
  if (
    process.env.NODE_ENV === 'production' &&
    (!process.env.STOREFRONT_URL || (parsedUrl.protocol !== 'https:' && parsedUrl.hostname !== 'localhost' && parsedUrl.hostname !== '127.0.0.1'))
  ) {
    throw new Error('Production STOREFRONT_URL must be configured with HTTPS.');
  }
  return provider;
}

async function createStripeCheckout(order) {
  const secretKey = String(process.env.STRIPE_SECRET_KEY || '').trim();
  if (!secretKey) {
    throw new Error('STRIPE_SECRET_KEY is required when PAYMENT_PROVIDER=stripe.');
  }

  const baseUrl = String(process.env.STOREFRONT_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const params = new URLSearchParams();
  params.set('mode', 'payment');
  params.set('success_url', `${baseUrl}/?payment=success&session_id={CHECKOUT_SESSION_ID}`);
  params.set('cancel_url', `${baseUrl}/?payment=cancelled`);
  params.set('client_reference_id', String(order.id));
  params.set('expires_at', String(Math.floor(Date.now() / 1000) + 30 * 60));
  params.set('metadata[payment_id]', String(order.id));
  params.set('metadata[user_id]', String(order.userId));
  params.set('customer_email', order.email);
  order.items.forEach((item, index) => {
    const prefix = `line_items[${index}]`;
    params.set(`${prefix}[price_data][currency]`, 'try');
    params.set(`${prefix}[price_data][unit_amount]`, String(Math.round(item.price * 100)));
    params.set(`${prefix}[price_data][product_data][name]`, item.title);
    params.set(`${prefix}[quantity]`, String(item.quantity));
  });

  return httpsPost(
    'https://api.stripe.com/v1/checkout/sessions',
    params.toString(),
    {
      Authorization: `Bearer ${secretKey}`,
      'Idempotency-Key': `indiestore-payment-${order.id}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(params.toString())
    }
  );
}

function verifyStripeWebhook(rawBody, signatureHeader, secret) {
  if (!secret || !signatureHeader) {
    throw new Error('Stripe webhook signing secret or signature header is missing.');
  }

  const parts = signatureHeader.split(',').reduce((result, part) => {
    const separator = part.indexOf('=');
    if (separator > 0) {
      const key = part.slice(0, separator);
      if (!result[key]) result[key] = [];
      result[key].push(part.slice(separator + 1));
    }
    return result;
  }, {});
  const timestamp = parts.t && Number(parts.t[0]);
  if (!timestamp || Math.abs(Date.now() / 1000 - timestamp) > 300 || !Array.isArray(parts.v1)) {
    throw new Error('Stripe webhook signature is invalid or expired.');
  }

  const expected = crypto.createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody.toString('utf8')}`)
    .digest();
  const verified = parts.v1.some((signature) => {
    if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
    const supplied = Buffer.from(signature, 'hex');
    return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
  });
  if (!verified) throw new Error('Stripe webhook signature verification failed.');

  return JSON.parse(rawBody.toString('utf8'));
}

module.exports = {
  providerName,
  validateConfiguration,
  createStripeCheckout,
  verifyStripeWebhook
};
