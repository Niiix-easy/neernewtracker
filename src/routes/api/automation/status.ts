import { createFileRoute } from "@tanstack/react-router";
import { guardianStore } from "../guard/overview";

export const Route = createFileRoute("/api/automation/status")({
  server: {
    handlers: {
      GET: async () => {
        const isKillSwitchActive = guardianStore.globalKillSwitch;
        const executedToday = guardianStore.history.filter(
          h => h.status === "EXECUTED" && h.timestamp.startsWith(new Date().toISOString().split("T")[0])
        ).length;
        
        const limitReached = executedToday >= (guardianStore.automationMode === "SAFE" ? 1 : 3);
        
        return new Response(
          JSON.stringify({
            activeMode: guardianStore.automationMode,
            globalKillSwitch: isKillSwitchActive,
            executedTodayCount: executedToday,
            dailyLimit: guardianStore.automationMode === "SAFE" ? 1 : 3,
            dailyLimitReached: limitReached,
            cooldownMinutes: guardianStore.cooldownMinutes,
            gatePassed: !isKillSwitchActive && !limitReached,
          }),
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
