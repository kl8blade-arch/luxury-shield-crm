import { NextRequest, NextResponse } from 'next/server'
import type Stripe from 'stripe'

// Lazy-init: the Stripe constructor throws when the secret is empty, which
// breaks Preview builds where STRIPE_SECRET_KEY only lives in Production.
// Constructing inside the handler defers the check to runtime.
async function getStripe(): Promise<Stripe> {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new Error('STRIPE_SECRET_KEY not set')
  const { default: StripeCtor } = await import('stripe')
  return new StripeCtor(key)
}

// Reads existing Vercel env vars (NEXT_PUBLIC_STRIPE_PRICE_*). Both "pro" and
// "professional" resolve to the same PRO entry, since the callers send
// "professional" (register/PLANS, packages/PLANS) but the Vercel envs are named PRO.
function resolvePriceId(planKey: string, isAnnual: boolean): string | null {
  const starter = {
    monthly: process.env.NEXT_PUBLIC_STRIPE_PRICE_STARTER_MONTHLY,
    annual: process.env.NEXT_PUBLIC_STRIPE_PRICE_STARTER_ANNUAL,
  }
  const pro = {
    monthly: process.env.NEXT_PUBLIC_STRIPE_PRICE_PRO_MONTHLY,
    annual: process.env.NEXT_PUBLIC_STRIPE_PRICE_PRO_ANNUAL,
  }
  const agency = {
    monthly: process.env.NEXT_PUBLIC_STRIPE_PRICE_AGENCY_MONTHLY,
    annual: process.env.NEXT_PUBLIC_STRIPE_PRICE_AGENCY_ANNUAL,
  }
  const table: Record<string, { monthly?: string; annual?: string }> = {
    starter,
    pro,
    professional: pro,
    agency,
  }
  const key = planKey?.toLowerCase?.()
  const entry = key ? table[key] : undefined
  if (!entry) return null
  return (isAnnual ? entry.annual : entry.monthly) ?? null
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({} as any))

    const {
      priceId: rawPriceId,
      planName: rawPlanName,
      packageId,
      packageName,
      agentId,
      email,
      isAnnual = false,
    } = body

    const planKey = packageId || rawPlanName
    const planName = packageName || rawPlanName || packageId
    const priceId = rawPriceId || (planKey ? resolvePriceId(planKey, !!isAnnual) : null)

    const missing: string[] = []
    if (!agentId) missing.push('agentId')
    if (!planKey) missing.push('packageId|planName')
    if (!priceId) missing.push(`priceId (no Stripe price mapped for plan="${planKey}", annual=${!!isAnnual})`)
    if (missing.length) {
      return NextResponse.json({ error: `Missing required fields: ${missing.join(', ')}` }, { status: 400 })
    }

    if (!process.env.NEXT_PUBLIC_APP_URL) {
      return NextResponse.json({ error: 'Server misconfigured: NEXT_PUBLIC_APP_URL not set' }, { status: 500 })
    }

    let stripe: Stripe
    try {
      stripe = await getStripe()
    } catch (e: any) {
      console.error('[Stripe Checkout] init failed:', e?.message)
      return NextResponse.json({ error: 'Stripe not configured in this environment' }, { status: 500 })
    }

    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      payment_method_types: ['card'],
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${process.env.NEXT_PUBLIC_APP_URL}/onboarding?checkout=success&plan=${planName}`,
      cancel_url: `${process.env.NEXT_PUBLIC_APP_URL}/register?checkout=cancelled`,
      ...(email ? { customer_email: email } : {}),
      metadata: {
        agentId,
        planName,
        isAnnual: isAnnual ? 'true' : 'false',
      },
      subscription_data: {
        metadata: {
          agentId,
          planName,
          isAnnual: isAnnual ? 'true' : 'false',
        },
      },
    })

    return NextResponse.json({ url: session.url })
  } catch (error: any) {
    console.error('[Stripe Checkout]', error)
    return NextResponse.json({ error: error.message || 'Error creating checkout session' }, { status: 500 })
  }
}
