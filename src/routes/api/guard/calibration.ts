import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/guard/calibration")({
  server: {
    handlers: {
      GET: async () => {
        // High fidelity simulated ML metrics for Shadow Calibration
        const calibrationData = {
          status: "SHADOW_TRAINING",
          calibrationProgress: 100, // 100% calibration calculations completed
          readyForReview: true,
          datasetRequirements: {
            minSessions: 500,
            actualSessions: 840,
            minBuyers: 20,
            actualBuyers: 32,
            requirementPassed: true,
          },
          timeframe: {
            trainingDays: 21,
            validationDays: 9,
            totalDays: 30,
            targetEvent: "Order.status=PAID",
            leakageProtection: "Eventos posteriores ao paidAt removidos",
          },
          sequencesConfig: {
            windowsMinutes: [30, 60, 360, 1440],
            maxSequenceLength: 4,
          },
          weights: [
            {
              signalName: "AddToCart",
              sessionsCount: 142,
              buyersCount: 19,
              rareSignal: false,
              manualWeight: 0.20,
              learnedWeight: 0.18,
              delta: "-10%",
              combinedWeight: 0.195, // (0.75 * 0.20) + (0.25 * 0.18)
            },
            {
              signalName: "InitiateCheckout",
              sessionsCount: 94,
              buyersCount: 22,
              rareSignal: false,
              manualWeight: 0.40,
              learnedWeight: 0.45,
              delta: "+12.5%",
              combinedWeight: 0.4125, // (0.75 * 0.40) + (0.25 * 0.45)
            },
            {
              signalName: "ViewContent_Premium_Plan",
              sessionsCount: 32,
              buyersCount: 6,
              rareSignal: false, // >= 30 sessions AND >= 5 buyers
              manualWeight: 0.10,
              learnedWeight: 0.115, // limited within +-20% of manual
              delta: "+15%",
              combinedWeight: 0.10375, // (0.75 * 0.10) + (0.25 * 0.115)
            },
            {
              signalName: "Rare_Wholesale_Inquiry",
              sessionsCount: 12,
              buyersCount: 2,
              rareSignal: true, // Filtered out as rare signal (requires >=30 sessions & >=5 buyers)
              manualWeight: 0.05,
              learnedWeight: 0.0,
              delta: "BLOCKED_RARE_SIGNAL",
              combinedWeight: 0.05, // 100% manual weight due to high noise
            }
          ]
        };

        return new Response(
          JSON.stringify(calibrationData),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "Cache-Control": "no-store",
            }
          }
        );
      }
    }
  }
});
