import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/guard/breakdown")({
  server: {
    handlers: {
      GET: async () => {
        // High fidelity simulated breakdown data hierarchy
        const breakdownData = [
          {
            id: "guard-c1",
            name: "Meta_Perf_Conversao_Frio_Lookalike_Setembro",
            type: "CAMPAIGN",
            spend: 4800.50,
            purchases: 54,
            dataAvailability: "COMPLETE",
            evidenceVolume: 840,
            adSets: [
              {
                id: "as-101",
                name: "AS_LAL_Compradores_1%_Checkout_30d",
                spend: 2800.00,
                purchases: 32,
                evidenceVolume: 510,
                ads: [
                  {
                    id: "ad-201",
                    name: "AD_Criativo_Video_V1_Depoimentos",
                    spend: 1800.00,
                    purchases: 22,
                    evidenceVolume: 340,
                    utms: [
                      {
                        utmSource: "facebook",
                        utmMedium: "cpc",
                        utmCampaign: "perf-lookalike",
                        spend: "1800.00", // Granular attribution is highly reliable here
                        purchases: 22,
                        evidenceVolume: 340,
                      }
                    ]
                  },
                  {
                    id: "ad-202",
                    name: "AD_Criativo_Imagem_Carrossel_Planos",
                    spend: 1000.00,
                    purchases: 10,
                    evidenceVolume: 170,
                    utms: [
                      {
                        utmSource: "facebook",
                        utmMedium: "cpc",
                        utmCampaign: "perf-lookalike",
                        spend: "1000.00",
                        purchases: 10,
                        evidenceVolume: 170,
                      }
                    ]
                  }
                ]
              },
              {
                id: "as-102",
                name: "AS_Interesses_MarketingDigital_Afiliados",
                spend: 2000.50,
                purchases: 22,
                evidenceVolume: 330,
                ads: [
                  {
                    id: "ad-203",
                    name: "AD_Criativo_Video_V2_Faturamento",
                    spend: 1500.00,
                    purchases: 18,
                    evidenceVolume: 245,
                    utms: [
                      {
                        utmSource: "facebook",
                        utmMedium: "cpc",
                        utmCampaign: "perf-interesses",
                        spend: "1500.00",
                        purchases: 18,
                        evidenceVolume: 245,
                      }
                    ]
                  },
                  {
                    id: "ad-204",
                    name: "AD_Criativo_Imagem_Estadao_Mockup",
                    spend: 500.50,
                    purchases: 4,
                    evidenceVolume: 85,
                    utms: [
                      {
                        utmSource: "facebook",
                        utmMedium: "cpc",
                        utmCampaign: "perf-interesses",
                        spend: "N/D", // Low-confidence attribution -> reported as N/D as required
                        purchases: 4,
                        evidenceVolume: 85,
                      }
                    ]
                  }
                ]
              }
            ]
          },
          {
            id: "guard-c2",
            name: "Meta_Remarketing_Checkout_Abandonado_Kiwify_7d",
            type: "CAMPAIGN",
            spend: 1200.00,
            purchases: 41,
            dataAvailability: "COMPLETE",
            evidenceVolume: 1210,
            adSets: [
              {
                id: "as-201",
                name: "AS_RMK_Checkout_Kiwify_7d_Todos",
                spend: 1200.00,
                purchases: 41,
                evidenceVolume: 1210,
                ads: [
                  {
                    id: "ad-301",
                    name: "AD_Rmk_Texto_Urgencia_Garantia",
                    spend: 800.00,
                    purchases: 29,
                    evidenceVolume: 850,
                    utms: [
                      {
                        utmSource: "instagram",
                        utmMedium: "stories",
                        utmCampaign: "rmk-kiwify",
                        spend: "800.00",
                        purchases: 29,
                        evidenceVolume: 850,
                      }
                    ]
                  },
                  {
                    id: "ad-302",
                    name: "AD_Rmk_Video_Quebrando_Objecoes",
                    spend: 400.00,
                    purchases: 12,
                    evidenceVolume: 360,
                    utms: [
                      {
                        utmSource: "instagram",
                        utmMedium: "stories",
                        utmCampaign: "rmk-kiwify",
                        spend: "400.00",
                        purchases: 12,
                        evidenceVolume: 360,
                      }
                    ]
                  }
                ]
              }
            ]
          },
          {
            id: "guard-c3",
            name: "Meta_Distribuição_VideoView_Stories_Frio",
            type: "CAMPAIGN",
            spend: 950.00,
            purchases: 0,
            dataAvailability: "COMPLETE",
            evidenceVolume: 14203,
            adSets: [
              {
                id: "as-301",
                name: "AS_Aberto_Frio_VideoView_Wide",
                spend: 950.00,
                purchases: 0,
                evidenceVolume: 14203,
                ads: [
                  {
                    id: "ad-401",
                    name: "AD_Stories_Institucional_01",
                    spend: 550.00,
                    purchases: 0,
                    evidenceVolume: 8200,
                    utms: [
                      {
                        utmSource: "facebook",
                        utmMedium: "stories",
                        utmCampaign: "videoview-frio",
                        spend: "550.00",
                        purchases: 0,
                        evidenceVolume: 8200,
                      }
                    ]
                  },
                  {
                    id: "ad-402",
                    name: "AD_Stories_Foco_Operacional_02",
                    spend: 400.00,
                    purchases: 0,
                    evidenceVolume: 6003,
                    utms: [
                      {
                        utmSource: "instagram",
                        utmMedium: "stories",
                        utmCampaign: "videoview-frio",
                        spend: "N/D", // Reported as N/D due to lack of granular conversion signal
                        purchases: 0,
                        evidenceVolume: 6003,
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ];

        return new Response(
          JSON.stringify(breakdownData),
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
