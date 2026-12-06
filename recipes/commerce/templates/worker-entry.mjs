import product from '__PRODUCT_ENTRY__';
export * from '__PRODUCT_ENTRY__';

// Catch mismatched credentials before a request or cron can reach the payment provider.
function modeMatches(env) {
  const mode = env.APP_MODE;
  if (mode !== 'live' && mode !== 'test') return false;
  const keys = [env.STRIPE_SECRET_KEY, env['STRIPE_SECRET_KEY_' + mode.toUpperCase()]].filter(Boolean);
  return keys.every(key => key.startsWith('sk_' + mode + '_') || key.startsWith('rk_' + mode + '_'));
}

export default {
  fetch(request,env,ctx) {
    if (!modeMatches(env)) return Response.json({error:'Check the Stripe credentials for this environment.'},{status:503});
    return product.fetch(request,env,ctx);
  },
  scheduled(event,env,ctx) {
    if (!modeMatches(env)) throw new Error('Check the Stripe credentials for this environment.');
    return product.scheduled(event,env,ctx);
  },
};
