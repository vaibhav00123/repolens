import { Router, raw } from "express";
import { billingService } from "../services/BillingService";

export const webhookRouter = Router();

webhookRouter.post(
  "/stripe",
  raw({ type: "application/json" }),
  async (req, res) => {
    const signature = String(req.headers["stripe-signature"] ?? "");
    try {
      const event = billingService.verifyWebhookEvent(req.body, signature);
      await billingService.handleEvent(event);
      res.json({ received: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Invalid webhook signature",
      });
    }
  }
);
