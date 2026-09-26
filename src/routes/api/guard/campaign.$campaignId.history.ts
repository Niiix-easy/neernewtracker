import { createFileRoute } from "@tanstack/react-router";
import { guardianStore } from "./overview";

export const Route = createFileRoute("/api/guard/campaign/$campaignId/history")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const { campaignId } = params as { campaignId: string };
        
        // Filter actions log by campaignId
        const filteredLogs = guardianStore.history.filter(h => h.campaignId === campaignId);
        
        return new Response(
          JSON.stringify({
            campaignId,
            history: filteredLogs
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
