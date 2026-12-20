import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { getAuthUser } from '@/cosmic/blocks/user-management/actions';

export async function POST(request: NextRequest) {
  try {
    if (!process.env.STRIPE_SECRET_KEY) {
      console.error('Missing STRIPE_SECRET_KEY environment variable');
      return NextResponse.json({ error: 'Stripe not configured' }, { status: 503 });
    }

    if (!process.env.STRIPE_PRICE_ID) {
      console.error('Missing STRIPE_PRICE_ID environment variable');
      return NextResponse.json({ error: 'Stripe price not configured' }, { status: 503 });
    }

    if (!process.env.NEXT_PUBLIC_APP_URL) {
      console.error('Missing NEXT_PUBLIC_APP_URL environment variable');
      return NextResponse.json({ error: 'App URL not configured' }, { status: 503 });
    }

    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, {
      apiVersion: '2025-01-27.acacia' as Stripe.LatestApiVersion,
    });

    let body;
    try {
      const text = await request.text();
      console.log('Request body text:', text);
      body = text ? JSON.parse(text) : {};
    } catch (parseError) {
      console.error('Error parsing request body:', parseError);
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const { email, firstName, lastName } = body;
    const authUser = await getAuthUser();
    const userId = authUser?.id ?? '';

    if (!email || !firstName || !lastName) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    let customer;
    try {
      const existingCustomers = await stripe.customers.list({
        email: email,
        limit: 1,
      });

      if (existingCustomers.data.length > 0) {
        customer = existingCustomers.data[0];
      } else {
        customer = await stripe.customers.create({
          email: email,
          name: `${firstName} ${lastName}`,
          metadata: {
            userId: userId || '',
            firstName,
            lastName,
          },
        });
      }
    } catch (error) {
      console.error('Error creating/retrieving customer:', error);
      return NextResponse.json({ error: 'Failed to create customer' }, { status: 500 });
    }

    console.log('Creating checkout session for:', email);
    // Our pinned Acacia API still uses payment_method_types for card-only checkout.
    const cardOnly = { payment_method_types: ['card'] };
    const session = await stripe.checkout.sessions.create({
      customer: customer.id,
      ...cardOnly,
      line_items: [
        {
          price: process.env.STRIPE_PRICE_ID,
          quantity: 1,
        },
      ],
      mode: 'subscription',
      success_url: `${process.env.NEXT_PUBLIC_APP_URL}/membership/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${process.env.NEXT_PUBLIC_APP_URL}/membership`,
      metadata: {
        userId: userId || '',
        firstName,
        lastName,
        email,
      },
    });

    console.log('Checkout session created successfully:', session.id);
    return NextResponse.json({ url: session.url });
  } catch (cause) {
    const error = cause instanceof Error ? cause : new Error('Failed to create checkout session');
    console.error('Error creating checkout session:', error);
    console.error('Error details:', error.message);
    return NextResponse.json(
      {
        error: error.message || 'Failed to create checkout session',
      },
      { status: 500 }
    );
  }
}
