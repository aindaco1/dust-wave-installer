config = YAML.safe_load_file('_config.yml', permitted_classes: [Date, Time]) || {}
worker = JSON.parse(File.read('worker/wrangler.jsonc'))
vars = worker.fetch('vars')
# Runtime sender identities and bootstrap accounts are provisioned as Worker secrets.
secrets = %w[SUPPORT_EMAIL UPDATES_EMAIL_FROM ORDERS_EMAIL_FROM PLEDGES_EMAIL_FROM ADMIN_USERS_JSON]
mirror = build_mirror_values(config, vars).compact.reject { |key, value| secrets.include?(key) || value == '' }
vars.merge!(mirror.transform_values(&:to_s))
vars['CANONICAL_SITE_BASE'] = vars.fetch('SITE_BASE')
vars['CANONICAL_WORKER_BASE'] = vars.fetch('WORKER_BASE')

if vars['APP_MODE'] == 'live'
  samples = Dir.glob('{_campaigns,_products}/*.md').any? do |p|
    record = File.read(p).split(/^---\s*$/, 3)[1]
    next false unless record
    YAML.safe_load(record, permitted_classes: [Date, Time])&.fetch('sample', false)
  end
  abort 'Replace sample content and turn off the sample banner before live deployment.' if samples || config.fetch('starter_sample', true)
  abort 'Set the live publishable key and verify your Stripe configuration before launch.' unless vars.fetch('STRIPE_PUBLISHABLE_KEY', '').start_with?('pk_live_')
elsif vars['APP_MODE'] != 'test'
  abort 'Choose test or live mode in the Worker configuration.'
elsif vars.fetch('STRIPE_PUBLISHABLE_KEY','').start_with?('pk_live_')
  abort 'Choose a Stripe test public key for a test Worker.'
end
File.write('worker/wrangler.deploy.json', JSON.pretty_generate(worker)+"\n")
