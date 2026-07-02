import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'

if (!process.env.STRIPE_SECRET_KEY) {
  console.error('[Stripe Checkout] STRIPE_SECRET_KEY is not set')
}
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? '')

function resolvePriceId(planKey: string, isAnnual: boolean): string | null {
  const table: Record<string, { monthly?: string; annual?: string }> = {
    starter: {
      monthly: process.env.STRIPE_PRICE_STARTER_MONTHLY,
      annual: process.env.STRIPE_PRICE_STARTER_ANNUAL,
    },
    professional: {
      monthly: process.env.STRIPE_PRICE_PROFESSIONAL_MONTHLY,
      annual: process.env.STRIPE_PRICE_PROFESSIONAL_ANNUAL,
    },
    agency: {
      monthly: process.env.STRIPE_PRICE_AGENCY_MONTHLY,
      annual: process.env.STRIPE_PRICE_AGENCY_ANNUAL,
    },
  }
  const entry = table[planKey?.toLowerCase?.()]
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
