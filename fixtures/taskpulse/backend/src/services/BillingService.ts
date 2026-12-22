import Stripe from "stripe";
import { env } from "../config/env";
import { prisma } from "../db/prisma";

const stripe = new Stripe(env.stripeSecretKey || "sk_test_unconfigured");

export class BillingService {
  verifyWebhookEvent(payload: Buffer, signature: string): Stripe.Event {
    return stripe.webhooks.constructEvent(
      payload,
      signature,
      env.stripeWebhookSecret
    );
  }

  async handleEvent(event: Stripe.Event): Promise<void> {
    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      const workspaceId = session.metadata?.workspaceId;
      if (workspaceId) {
        await prisma.workspace.update({
          where: { id: workspaceId },
          data: { plan: "pro", stripeId: String(session.customer ?? "") },
        });
      }
    }
  }
}

export const billingService = new BillingService();
