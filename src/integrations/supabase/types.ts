export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      account_members: {
        Row: {
          account_id: string
          created_at: string
          id: string
          role: Database["public"]["Enums"]["account_role"]
          user_id: string
        }
        Insert: {
          account_id: string
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["account_role"]
          user_id: string
        }
        Update: {
          account_id?: string
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["account_role"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_members_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      accounts: {
        Row: {
          created_at: string
          display_name: string
          id: string
          is_active: boolean
          tax_identity_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          display_name: string
          id?: string
          is_active?: boolean
          tax_identity_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_name?: string
          id?: string
          is_active?: boolean
          tax_identity_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounts_tax_identity_id_fkey"
            columns: ["tax_identity_id"]
            isOneToOne: false
            referencedRelation: "tax_identities"
            referencedColumns: ["id"]
          },
        ]
      }
      admin_export_jobs: {
        Row: {
          cancel_requested: boolean
          connection_id: string | null
          content: string | null
          created_at: string
          error_message: string | null
          filename: string
          finished_at: string | null
          format: string
          id: string
          kind: string
          params: Json
          row_count: number
          size_bytes: number
          started_at: string | null
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          cancel_requested?: boolean
          connection_id?: string | null
          content?: string | null
          created_at?: string
          error_message?: string | null
          filename: string
          finished_at?: string | null
          format: string
          id?: string
          kind: string
          params?: Json
          row_count?: number
          size_bytes?: number
          started_at?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          cancel_requested?: boolean
          connection_id?: string | null
          content?: string | null
          created_at?: string
          error_message?: string | null
          filename?: string
          finished_at?: string | null
          format?: string
          id?: string
          kind?: string
          params?: Json
          row_count?: number
          size_bytes?: number
          started_at?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      admin_filter_presets: {
        Row: {
          created_at: string
          filters: Json
          id: string
          name: string
          owner_user_id: string
          scope: string
          share_token: string | null
          shared: boolean
          updated_at: string
          use_count: number
        }
        Insert: {
          created_at?: string
          filters?: Json
          id?: string
          name: string
          owner_user_id: string
          scope: string
          share_token?: string | null
          shared?: boolean
          updated_at?: string
          use_count?: number
        }
        Update: {
          created_at?: string
          filters?: Json
          id?: string
          name?: string
          owner_user_id?: string
          scope?: string
          share_token?: string | null
          shared?: boolean
          updated_at?: string
          use_count?: number
        }
        Relationships: []
      }
      admin_live_thresholds: {
        Row: {
          duplicates: number
          latency_ms: number
          updated_at: string
          user_id: string
        }
        Insert: {
          duplicates?: number
          latency_ms?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          duplicates?: number
          latency_ms?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      admin_sensitive_audit: {
        Row: {
          action: string
          actor_email: string | null
          actor_id: string | null
          created_at: string
          details: string | null
          id: string
          payload: Json | null
          route: string
          target: string | null
        }
        Insert: {
          action: string
          actor_email?: string | null
          actor_id?: string | null
          created_at?: string
          details?: string | null
          id?: string
          payload?: Json | null
          route?: string
          target?: string | null
        }
        Update: {
          action?: string
          actor_email?: string | null
          actor_id?: string | null
          created_at?: string
          details?: string | null
          id?: string
          payload?: Json | null
          route?: string
          target?: string | null
        }
        Relationships: []
      }
      alert_dead_letters: {
        Row: {
          attempts: number
          channel: string
          correlation_id: string | null
          created_at: string
          id: string
          integration_key: string
          last_error: string | null
          metric: string | null
          payload: Json
          resolved_at: string | null
          resolved_by: string | null
          status: string
          updated_at: string
        }
        Insert: {
          attempts?: number
          channel: string
          correlation_id?: string | null
          created_at?: string
          id?: string
          integration_key: string
          last_error?: string | null
          metric?: string | null
          payload?: Json
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          channel?: string
          correlation_id?: string | null
          created_at?: string
          id?: string
          integration_key?: string
          last_error?: string | null
          metric?: string | null
          payload?: Json
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      alert_delivery_attempts: {
        Row: {
          actor_user_id: string | null
          attempt_no: number
          backoff_ms: number | null
          channel: string
          correlation_id: string | null
          created_at: string
          error: string | null
          http_status: number | null
          id: string
          integration_key: string
          latency_ms: number | null
          metric: string | null
          mode: string
          next_attempt_at: string | null
          replay_of: string | null
          status: string
        }
        Insert: {
          actor_user_id?: string | null
          attempt_no?: number
          backoff_ms?: number | null
          channel: string
          correlation_id?: string | null
          created_at?: string
          error?: string | null
          http_status?: number | null
          id?: string
          integration_key: string
          latency_ms?: number | null
          metric?: string | null
          mode?: string
          next_attempt_at?: string | null
          replay_of?: string | null
          status: string
        }
        Update: {
          actor_user_id?: string | null
          attempt_no?: number
          backoff_ms?: number | null
          channel?: string
          correlation_id?: string | null
          created_at?: string
          error?: string | null
          http_status?: number | null
          id?: string
          integration_key?: string
          latency_ms?: number | null
          metric?: string | null
          mode?: string
          next_attempt_at?: string | null
          replay_of?: string | null
          status?: string
        }
        Relationships: []
      }
      alert_destinations: {
        Row: {
          category: string
          cooldown_minutes: number
          email_to: string | null
          enabled: boolean
          id: string
          integration_key: string
          min_severity: string
          slack_webhook_url: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          category?: string
          cooldown_minutes?: number
          email_to?: string | null
          enabled?: boolean
          id?: string
          integration_key: string
          min_severity?: string
          slack_webhook_url?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          category?: string
          cooldown_minutes?: number
          email_to?: string | null
          enabled?: boolean
          id?: string
          integration_key?: string
          min_severity?: string
          slack_webhook_url?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      alert_message_templates: {
        Row: {
          body_template: string
          channel: string
          created_at: string
          enabled: boolean
          id: string
          kind: string
          subject: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          body_template: string
          channel: string
          created_at?: string
          enabled?: boolean
          id?: string
          kind?: string
          subject?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          body_template?: string
          channel?: string
          created_at?: string
          enabled?: boolean
          id?: string
          kind?: string
          subject?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      alert_threshold_profiles: {
        Row: {
          channel: string
          created_at: string
          enabled: boolean
          id: string
          min_volume: number
          profile: string
          rate_limited_pct: number
          streaming_failures: number
          truncated_pct: number
          updated_at: string
          updated_by: string | null
          window_minutes: number
        }
        Insert: {
          channel: string
          created_at?: string
          enabled?: boolean
          id?: string
          min_volume?: number
          profile: string
          rate_limited_pct?: number
          streaming_failures?: number
          truncated_pct?: number
          updated_at?: string
          updated_by?: string | null
          window_minutes?: number
        }
        Update: {
          channel?: string
          created_at?: string
          enabled?: boolean
          id?: string
          min_volume?: number
          profile?: string
          rate_limited_pct?: number
          streaming_failures?: number
          truncated_pct?: number
          updated_at?: string
          updated_by?: string | null
          window_minutes?: number
        }
        Relationships: []
      }
      api_catalog_test_runs: {
        Row: {
          attempts: number
          auth_kind: string
          body_snippet: string | null
          changed: boolean
          created_at: string
          duration_ms: number
          expected: string | null
          headers: Json
          id: string
          method: string
          notes: string | null
          ok: boolean
          path: string
          previous_status: number | null
          ran_at: string
          recovered: boolean
          route_key: string
          status: number
          tags: string[]
          timed_out: boolean
          user_id: string
          viewport: string
        }
        Insert: {
          attempts?: number
          auth_kind: string
          body_snippet?: string | null
          changed?: boolean
          created_at?: string
          duration_ms?: number
          expected?: string | null
          headers?: Json
          id?: string
          method: string
          notes?: string | null
          ok: boolean
          path: string
          previous_status?: number | null
          ran_at?: string
          recovered?: boolean
          route_key: string
          status: number
          tags?: string[]
          timed_out?: boolean
          user_id: string
          viewport: string
        }
        Update: {
          attempts?: number
          auth_kind?: string
          body_snippet?: string | null
          changed?: boolean
          created_at?: string
          duration_ms?: number
          expected?: string | null
          headers?: Json
          id?: string
          method?: string
          notes?: string | null
          ok?: boolean
          path?: string
          previous_status?: number | null
          ran_at?: string
          recovered?: boolean
          route_key?: string
          status?: number
          tags?: string[]
          timed_out?: boolean
          user_id?: string
          viewport?: string
        }
        Relationships: []
      }
      api_status_history: {
        Row: {
          detail: string | null
          id: number
          integration_key: string
          latency_ms: number | null
          status: string
          ts: string
        }
        Insert: {
          detail?: string | null
          id?: number
          integration_key: string
          latency_ms?: number | null
          status: string
          ts?: string
        }
        Update: {
          detail?: string | null
          id?: number
          integration_key?: string
          latency_ms?: number | null
          status?: string
          ts?: string
        }
        Relationships: []
      }
      app_notification_queue: {
        Row: {
          attempts: number
          body: string
          correlation_id: string
          created_at: string
          delivered_at: string | null
          id: string
          kind: string
          last_error: string | null
          max_attempts: number
          next_attempt_at: string
          payload: Json
          read_at: string | null
          sender: string
          status: string
          subject: string
          updated_at: string
          user_id: string
        }
        Insert: {
          attempts?: number
          body: string
          correlation_id: string
          created_at?: string
          delivered_at?: string | null
          id?: string
          kind: string
          last_error?: string | null
          max_attempts?: number
          next_attempt_at?: string
          payload?: Json
          read_at?: string | null
          sender?: string
          status?: string
          subject: string
          updated_at?: string
          user_id: string
        }
        Update: {
          attempts?: number
          body?: string
          correlation_id?: string
          created_at?: string
          delivered_at?: string | null
          id?: string
          kind?: string
          last_error?: string | null
          max_attempts?: number
          next_attempt_at?: string
          payload?: Json
          read_at?: string | null
          sender?: string
          status?: string
          subject?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      app_settings: {
        Row: {
          key: string
          updated_at: string
          updated_by: string | null
          value: Json
        }
        Insert: {
          key: string
          updated_at?: string
          updated_by?: string | null
          value?: Json
        }
        Update: {
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: Json
        }
        Relationships: []
      }
      authz_events: {
        Row: {
          action: string
          actor_email: string | null
          actor_id: string | null
          at: string
          details: Json | null
          id: string
          ip: string | null
          outcome: string
          reason: string | null
          route: string
          user_agent: string | null
        }
        Insert: {
          action: string
          actor_email?: string | null
          actor_id?: string | null
          at?: string
          details?: Json | null
          id?: string
          ip?: string | null
          outcome: string
          reason?: string | null
          route: string
          user_agent?: string | null
        }
        Update: {
          action?: string
          actor_email?: string | null
          actor_id?: string | null
          at?: string
          details?: Json | null
          id?: string
          ip?: string | null
          outcome?: string
          reason?: string | null
          route?: string
          user_agent?: string | null
        }
        Relationships: []
      }
      backfill_history: {
        Row: {
          actor_email: string | null
          created_at: string
          duration_ms: number
          error: string | null
          events_count: number
          id: string
          source: string
          status: string
          window_from: string | null
          window_to: string | null
        }
        Insert: {
          actor_email?: string | null
          created_at?: string
          duration_ms?: number
          error?: string | null
          events_count?: number
          id?: string
          source: string
          status: string
          window_from?: string | null
          window_to?: string | null
        }
        Update: {
          actor_email?: string | null
          created_at?: string
          duration_ms?: number
          error?: string | null
          events_count?: number
          id?: string
          source?: string
          status?: string
          window_from?: string | null
          window_to?: string | null
        }
        Relationships: []
      }
      campaign_export_jobs: {
        Row: {
          actor_email: string | null
          bytes_count: number
          content: string | null
          created_at: string
          error: string | null
          expires_at: string
          filters: Json
          finished_at: string | null
          format: string
          id: string
          rows_count: number
          sha256: string | null
          status: string
          user_id: string
        }
        Insert: {
          actor_email?: string | null
          bytes_count?: number
          content?: string | null
          created_at?: string
          error?: string | null
          expires_at?: string
          filters?: Json
          finished_at?: string | null
          format?: string
          id?: string
          rows_count?: number
          sha256?: string | null
          status?: string
          user_id: string
        }
        Update: {
          actor_email?: string | null
          bytes_count?: number
          content?: string | null
          created_at?: string
          error?: string | null
          expires_at?: string
          filters?: Json
          finished_at?: string | null
          format?: string
          id?: string
          rows_count?: number
          sha256?: string | null
          status?: string
          user_id?: string
        }
        Relationships: []
      }
      campaign_metrics: {
        Row: {
          avg_duration_ms: number
          avg_scroll_pct: number
          bounce_sessions: number
          campaign: string | null
          computed_at: string
          conversions_count: number
          day: string
          events_count: number
          id: string
          intent_count: number
          medium: string | null
          pageviews_count: number
          pixel_key: string | null
          revenue: number
          sessions_count: number
          source: string
          visitors_count: number
        }
        Insert: {
          avg_duration_ms?: number
          avg_scroll_pct?: number
          bounce_sessions?: number
          campaign?: string | null
          computed_at?: string
          conversions_count?: number
          day: string
          events_count?: number
          id?: string
          intent_count?: number
          medium?: string | null
          pageviews_count?: number
          pixel_key?: string | null
          revenue?: number
          sessions_count?: number
          source?: string
          visitors_count?: number
        }
        Update: {
          avg_duration_ms?: number
          avg_scroll_pct?: number
          bounce_sessions?: number
          campaign?: string | null
          computed_at?: string
          conversions_count?: number
          day?: string
          events_count?: number
          id?: string
          intent_count?: number
          medium?: string | null
          pageviews_count?: number
          pixel_key?: string | null
          revenue?: number
          sessions_count?: number
          source?: string
          visitors_count?: number
        }
        Relationships: []
      }
      campaign_reconciliation_runs: {
        Row: {
          created_at: string
          critical_count: number
          days: number
          error: string | null
          finished_at: string | null
          id: string
          ok_count: number
          rows_total: number
          source: string
          started_at: string
          status: string
          summary: Json
          warn_count: number
          worst_drift_pct: number
        }
        Insert: {
          created_at?: string
          critical_count?: number
          days?: number
          error?: string | null
          finished_at?: string | null
          id?: string
          ok_count?: number
          rows_total?: number
          source?: string
          started_at?: string
          status?: string
          summary?: Json
          warn_count?: number
          worst_drift_pct?: number
        }
        Update: {
          created_at?: string
          critical_count?: number
          days?: number
          error?: string | null
          finished_at?: string | null
          id?: string
          ok_count?: number
          rows_total?: number
          source?: string
          started_at?: string
          status?: string
          summary?: Json
          warn_count?: number
          worst_drift_pct?: number
        }
        Relationships: []
      }
      campaign_rollup_alert_settings: {
        Row: {
          auto_requeue: boolean
          id: string
          max_delay_hours: number
          requeue_window_days: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          auto_requeue?: boolean
          id?: string
          max_delay_hours?: number
          requeue_window_days?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          auto_requeue?: boolean
          id?: string
          max_delay_hours?: number
          requeue_window_days?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      campaign_rollup_alerts: {
        Row: {
          ack_note: string | null
          acknowledged_at: string | null
          acknowledged_by: string | null
          created_at: string
          delay_hours: number | null
          detail: string | null
          id: string
          kind: string
          last_success_at: string | null
          notified_at: string | null
          requeue_result: string | null
          requeued: boolean
          resolved_at: string | null
          retry_count: number
          run_id: string | null
          scope_campaign: string | null
          scope_source: string | null
        }
        Insert: {
          ack_note?: string | null
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          created_at?: string
          delay_hours?: number | null
          detail?: string | null
          id?: string
          kind: string
          last_success_at?: string | null
          notified_at?: string | null
          requeue_result?: string | null
          requeued?: boolean
          resolved_at?: string | null
          retry_count?: number
          run_id?: string | null
          scope_campaign?: string | null
          scope_source?: string | null
        }
        Update: {
          ack_note?: string | null
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          created_at?: string
          delay_hours?: number | null
          detail?: string | null
          id?: string
          kind?: string
          last_success_at?: string | null
          notified_at?: string | null
          requeue_result?: string | null
          requeued?: boolean
          resolved_at?: string | null
          retry_count?: number
          run_id?: string | null
          scope_campaign?: string | null
          scope_source?: string | null
        }
        Relationships: []
      }
      campaign_rollup_runs: {
        Row: {
          actor_email: string | null
          actor_user_id: string | null
          error: string | null
          finished_at: string | null
          id: string
          rows_upserted: number
          source: string
          started_at: string
          status: string
          window_days: number
        }
        Insert: {
          actor_email?: string | null
          actor_user_id?: string | null
          error?: string | null
          finished_at?: string | null
          id?: string
          rows_upserted?: number
          source?: string
          started_at?: string
          status?: string
          window_days?: number
        }
        Update: {
          actor_email?: string | null
          actor_user_id?: string | null
          error?: string | null
          finished_at?: string | null
          id?: string
          rows_upserted?: number
          source?: string
          started_at?: string
          status?: string
          window_days?: number
        }
        Relationships: []
      }
      e2e_test_runs: {
        Row: {
          created_at: string
          duration_ms: number | null
          error_message: string | null
          har_url: string | null
          id: string
          logs: string | null
          module: string
          recorded_by: string | null
          screenshot_url: string | null
          status: string
          suite: string
          updated_at: string
          video_url: string | null
        }
        Insert: {
          created_at?: string
          duration_ms?: number | null
          error_message?: string | null
          har_url?: string | null
          id?: string
          logs?: string | null
          module: string
          recorded_by?: string | null
          screenshot_url?: string | null
          status: string
          suite: string
          updated_at?: string
          video_url?: string | null
        }
        Update: {
          created_at?: string
          duration_ms?: number | null
          error_message?: string | null
          har_url?: string | null
          id?: string
          logs?: string | null
          module?: string
          recorded_by?: string | null
          screenshot_url?: string | null
          status?: string
          suite?: string
          updated_at?: string
          video_url?: string | null
        }
        Relationships: []
      }
      export_alert_thresholds: {
        Row: {
          cooldown_minutes: number
          created_at: string
          enabled: boolean
          id: string
          min_volume: number
          rate_limited_pct: number
          streaming_failures: number
          truncated_pct: number
          updated_at: string
          window_minutes: number
        }
        Insert: {
          cooldown_minutes?: number
          created_at?: string
          enabled?: boolean
          id?: string
          min_volume?: number
          rate_limited_pct?: number
          streaming_failures?: number
          truncated_pct?: number
          updated_at?: string
          window_minutes?: number
        }
        Update: {
          cooldown_minutes?: number
          created_at?: string
          enabled?: boolean
          id?: string
          min_volume?: number
          rate_limited_pct?: number
          streaming_failures?: number
          truncated_pct?: number
          updated_at?: string
          window_minutes?: number
        }
        Relationships: []
      }
      export_audit_log: {
        Row: {
          actor_email: string | null
          attempt_count: number
          bytes: number | null
          correlation_id: string | null
          created_at: string
          error_message: string | null
          expires_at: string | null
          filters: Json
          finished_at: string | null
          format: string
          id: string
          latency_ms: number | null
          pages_delivered: number | null
          pages_expected: number | null
          phase: string | null
          resumed_from_offset: number | null
          route: string
          row_count: number | null
          scope: string | null
          started_at: string
          status: string
          timeline: Json
          user_id: string
        }
        Insert: {
          actor_email?: string | null
          attempt_count?: number
          bytes?: number | null
          correlation_id?: string | null
          created_at?: string
          error_message?: string | null
          expires_at?: string | null
          filters?: Json
          finished_at?: string | null
          format: string
          id?: string
          latency_ms?: number | null
          pages_delivered?: number | null
          pages_expected?: number | null
          phase?: string | null
          resumed_from_offset?: number | null
          route?: string
          row_count?: number | null
          scope?: string | null
          started_at?: string
          status?: string
          timeline?: Json
          user_id: string
        }
        Update: {
          actor_email?: string | null
          attempt_count?: number
          bytes?: number | null
          correlation_id?: string | null
          created_at?: string
          error_message?: string | null
          expires_at?: string | null
          filters?: Json
          finished_at?: string | null
          format?: string
          id?: string
          latency_ms?: number | null
          pages_delivered?: number | null
          pages_expected?: number | null
          phase?: string | null
          resumed_from_offset?: number | null
          route?: string
          row_count?: number | null
          scope?: string | null
          started_at?: string
          status?: string
          timeline?: Json
          user_id?: string
        }
        Relationships: []
      }
      export_checkpoints: {
        Row: {
          bytes_emitted: number
          cancel_reason: string | null
          cancel_requested: boolean
          canceled_at: string | null
          canceled_by: string | null
          canceled_correlation_ids: string[]
          completed_correlation_ids: string[]
          content_sha256: string | null
          correlation_ids: string[]
          created_at: string
          cursor_created_at: string | null
          cursor_id: string | null
          cursor_table: string
          estimated_bytes: number | null
          estimated_rows: number | null
          etag: string | null
          export_key: string
          filters: Json
          format: string
          id: string
          jti: string | null
          last_error: string | null
          parts: Json
          rows_by_correlation: Json
          rows_emitted: number
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          bytes_emitted?: number
          cancel_reason?: string | null
          cancel_requested?: boolean
          canceled_at?: string | null
          canceled_by?: string | null
          canceled_correlation_ids?: string[]
          completed_correlation_ids?: string[]
          content_sha256?: string | null
          correlation_ids?: string[]
          created_at?: string
          cursor_created_at?: string | null
          cursor_id?: string | null
          cursor_table?: string
          estimated_bytes?: number | null
          estimated_rows?: number | null
          etag?: string | null
          export_key: string
          filters?: Json
          format?: string
          id?: string
          jti?: string | null
          last_error?: string | null
          parts?: Json
          rows_by_correlation?: Json
          rows_emitted?: number
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          bytes_emitted?: number
          cancel_reason?: string | null
          cancel_requested?: boolean
          canceled_at?: string | null
          canceled_by?: string | null
          canceled_correlation_ids?: string[]
          completed_correlation_ids?: string[]
          content_sha256?: string | null
          correlation_ids?: string[]
          created_at?: string
          cursor_created_at?: string | null
          cursor_id?: string | null
          cursor_table?: string
          estimated_bytes?: number | null
          estimated_rows?: number | null
          etag?: string | null
          export_key?: string
          filters?: Json
          format?: string
          id?: string
          jti?: string | null
          last_error?: string | null
          parts?: Json
          rows_by_correlation?: Json
          rows_emitted?: number
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      export_failure_alerts: {
        Row: {
          acknowledged_at: string | null
          acknowledged_by: string | null
          channel: string | null
          correlation_id: string | null
          created_at: string
          details: Json
          dispatched: boolean
          id: string
          metric: string
          observed: number
          profile: string | null
          sample_size: number
          scope: string
          severity: string
          threshold: number
          updated_at: string
          window_minutes: number
        }
        Insert: {
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          channel?: string | null
          correlation_id?: string | null
          created_at?: string
          details?: Json
          dispatched?: boolean
          id?: string
          metric: string
          observed?: number
          profile?: string | null
          sample_size?: number
          scope?: string
          severity?: string
          threshold?: number
          updated_at?: string
          window_minutes?: number
        }
        Update: {
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          channel?: string | null
          correlation_id?: string | null
          created_at?: string
          details?: Json
          dispatched?: boolean
          id?: string
          metric?: string
          observed?: number
          profile?: string | null
          sample_size?: number
          scope?: string
          severity?: string
          threshold?: number
          updated_at?: string
          window_minutes?: number
        }
        Relationships: []
      }
      export_job_records: {
        Row: {
          attempts: number
          audit_id: string | null
          correlation_id: string
          created_at: string
          error_message: string | null
          id: string
          job_finished_at: string | null
          job_id: string
          job_started_at: string | null
          job_status: string
          user_id: string
        }
        Insert: {
          attempts?: number
          audit_id?: string | null
          correlation_id: string
          created_at?: string
          error_message?: string | null
          id?: string
          job_finished_at?: string | null
          job_id: string
          job_started_at?: string | null
          job_status: string
          user_id?: string
        }
        Update: {
          attempts?: number
          audit_id?: string | null
          correlation_id?: string
          created_at?: string
          error_message?: string | null
          id?: string
          job_finished_at?: string | null
          job_id?: string
          job_started_at?: string | null
          job_status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "export_job_records_audit_id_fkey"
            columns: ["audit_id"]
            isOneToOne: false
            referencedRelation: "export_audit_log"
            referencedColumns: ["id"]
          },
        ]
      }
      export_privileges: {
        Row: {
          can_batch: boolean
          can_export: boolean
          created_at: string
          max_rows: number
          note: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          can_batch?: boolean
          can_export?: boolean
          created_at?: string
          max_rows?: number
          note?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          can_batch?: boolean
          can_export?: boolean
          created_at?: string
          max_rows?: number
          note?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      export_resume_audit: {
        Row: {
          actor_email: string | null
          bytes_added: number
          checkpoint_id: string | null
          client_ip: string | null
          correlation_ids: string[]
          created_at: string
          cursor_created_at: string | null
          cursor_id: string | null
          cursor_table: string | null
          export_key: string
          format: string
          id: string
          jti: string | null
          outcome: string | null
          previous_status: string | null
          reason: string
          resumed_bytes: number
          resumed_rows: number
          rows_added: number
          updated_at: string
          user_agent: string | null
          user_id: string
        }
        Insert: {
          actor_email?: string | null
          bytes_added?: number
          checkpoint_id?: string | null
          client_ip?: string | null
          correlation_ids?: string[]
          created_at?: string
          cursor_created_at?: string | null
          cursor_id?: string | null
          cursor_table?: string | null
          export_key: string
          format?: string
          id?: string
          jti?: string | null
          outcome?: string | null
          previous_status?: string | null
          reason?: string
          resumed_bytes?: number
          resumed_rows?: number
          rows_added?: number
          updated_at?: string
          user_agent?: string | null
          user_id: string
        }
        Update: {
          actor_email?: string | null
          bytes_added?: number
          checkpoint_id?: string | null
          client_ip?: string | null
          correlation_ids?: string[]
          created_at?: string
          cursor_created_at?: string | null
          cursor_id?: string | null
          cursor_table?: string | null
          export_key?: string
          format?: string
          id?: string
          jti?: string | null
          outcome?: string | null
          previous_status?: string | null
          reason?: string
          resumed_bytes?: number
          resumed_rows?: number
          rows_added?: number
          updated_at?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: []
      }
      fiscal_config: {
        Row: {
          certificate_expires_at: string | null
          certificate_uploaded: boolean
          cnpj: string | null
          created_at: string
          environment: string
          failure_alert_min_events: number
          failure_alert_threshold: number
          id: string
          last_scheduled_run_at: string | null
          last_test_at: string | null
          last_test_detail: string | null
          last_test_status: string | null
          next_run_at: string | null
          nf_feature_enabled: boolean
          provider: string
          razao_social: string | null
          schedule_enabled: boolean
          schedule_interval_hours: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          certificate_expires_at?: string | null
          certificate_uploaded?: boolean
          cnpj?: string | null
          created_at?: string
          environment?: string
          failure_alert_min_events?: number
          failure_alert_threshold?: number
          id?: string
          last_scheduled_run_at?: string | null
          last_test_at?: string | null
          last_test_detail?: string | null
          last_test_status?: string | null
          next_run_at?: string | null
          nf_feature_enabled?: boolean
          provider?: string
          razao_social?: string | null
          schedule_enabled?: boolean
          schedule_interval_hours?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          certificate_expires_at?: string | null
          certificate_uploaded?: boolean
          cnpj?: string | null
          created_at?: string
          environment?: string
          failure_alert_min_events?: number
          failure_alert_threshold?: number
          id?: string
          last_scheduled_run_at?: string | null
          last_test_at?: string | null
          last_test_detail?: string | null
          last_test_status?: string | null
          next_run_at?: string | null
          nf_feature_enabled?: boolean
          provider?: string
          razao_social?: string | null
          schedule_enabled?: boolean
          schedule_interval_hours?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      fiscal_documents: {
        Row: {
          chave: string | null
          created_at: string
          environment: string
          error: string | null
          id: string
          kind: string
          numero: string | null
          payload: Json | null
          provider: string
          ref: string
          response: Json | null
          serie: string | null
          status: string
          synced_at: string | null
          updated_at: string
          valor_total: number | null
        }
        Insert: {
          chave?: string | null
          created_at?: string
          environment?: string
          error?: string | null
          id?: string
          kind: string
          numero?: string | null
          payload?: Json | null
          provider?: string
          ref: string
          response?: Json | null
          serie?: string | null
          status: string
          synced_at?: string | null
          updated_at?: string
          valor_total?: number | null
        }
        Update: {
          chave?: string | null
          created_at?: string
          environment?: string
          error?: string | null
          id?: string
          kind?: string
          numero?: string | null
          payload?: Json | null
          provider?: string
          ref?: string
          response?: Json | null
          serie?: string | null
          status?: string
          synced_at?: string | null
          updated_at?: string
          valor_total?: number | null
        }
        Relationships: []
      }
      fiscal_sync_jobs: {
        Row: {
          cancel_requested: boolean
          created_at: string
          detail: string | null
          elapsed_ms: number | null
          environment: string
          failed: number
          finished_at: string | null
          id: string
          pending: number
          processed: number
          scheduled: boolean
          started_at: string | null
          status: string
          triggered_by: string | null
          updated: number
          updated_at: string
        }
        Insert: {
          cancel_requested?: boolean
          created_at?: string
          detail?: string | null
          elapsed_ms?: number | null
          environment?: string
          failed?: number
          finished_at?: string | null
          id?: string
          pending?: number
          processed?: number
          scheduled?: boolean
          started_at?: string | null
          status?: string
          triggered_by?: string | null
          updated?: number
          updated_at?: string
        }
        Update: {
          cancel_requested?: boolean
          created_at?: string
          detail?: string | null
          elapsed_ms?: number | null
          environment?: string
          failed?: number
          finished_at?: string | null
          id?: string
          pending?: number
          processed?: number
          scheduled?: boolean
          started_at?: string | null
          status?: string
          triggered_by?: string | null
          updated?: number
          updated_at?: string
        }
        Relationships: []
      }
      fiscal_test_logs: {
        Row: {
          actor_id: string | null
          created_at: string
          delivery_id: string | null
          detail: string | null
          endpoint: string
          environment: string
          id: string
          job_id: string | null
          latency_ms: number | null
          ok: boolean
          request_payload: Json | null
          response_payload: Json | null
          stack: string | null
          status_code: number | null
        }
        Insert: {
          actor_id?: string | null
          created_at?: string
          delivery_id?: string | null
          detail?: string | null
          endpoint: string
          environment: string
          id?: string
          job_id?: string | null
          latency_ms?: number | null
          ok?: boolean
          request_payload?: Json | null
          response_payload?: Json | null
          stack?: string | null
          status_code?: number | null
        }
        Update: {
          actor_id?: string | null
          created_at?: string
          delivery_id?: string | null
          detail?: string | null
          endpoint?: string
          environment?: string
          id?: string
          job_id?: string | null
          latency_ms?: number | null
          ok?: boolean
          request_payload?: Json | null
          response_payload?: Json | null
          stack?: string | null
          status_code?: number | null
        }
        Relationships: []
      }
      fraud_signals: {
        Row: {
          created_at: string
          detail: Json
          id: string
          session_id: string | null
          severity: number
          signal_type: string
          visitor_id: string | null
        }
        Insert: {
          created_at?: string
          detail?: Json
          id?: string
          session_id?: string | null
          severity?: number
          signal_type: string
          visitor_id?: string | null
        }
        Update: {
          created_at?: string
          detail?: Json
          id?: string
          session_id?: string | null
          severity?: number
          signal_type?: string
          visitor_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "fraud_signals_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "visitor_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fraud_signals_visitor_id_fkey"
            columns: ["visitor_id"]
            isOneToOne: false
            referencedRelation: "visitors"
            referencedColumns: ["id"]
          },
        ]
      }
      isolation_probe_runs: {
        Row: {
          actor_id: string | null
          created_at: string
          failed_others: string[]
          id: string
          isolated: boolean
          mode: string
          reports: Json
          target: string
        }
        Insert: {
          actor_id?: string | null
          created_at?: string
          failed_others?: string[]
          id?: string
          isolated: boolean
          mode: string
          reports?: Json
          target: string
        }
        Update: {
          actor_id?: string | null
          created_at?: string
          failed_others?: string[]
          id?: string
          isolated?: boolean
          mode?: string
          reports?: Json
          target?: string
        }
        Relationships: []
      }
      lgpd_cleanup_runs: {
        Row: {
          created_at: string
          error: string | null
          expired_ids: string[]
          id: string
          ok: boolean
          removed: number
          scanned: number
        }
        Insert: {
          created_at?: string
          error?: string | null
          expired_ids?: string[]
          id?: string
          ok?: boolean
          removed?: number
          scanned?: number
        }
        Update: {
          created_at?: string
          error?: string | null
          expired_ids?: string[]
          id?: string
          ok?: boolean
          removed?: number
          scanned?: number
        }
        Relationships: []
      }
      lgpd_requests: {
        Row: {
          completed_at: string | null
          created_at: string
          download_expires_at: string | null
          error: string | null
          id: string
          kind: string
          requested_at: string
          status: string
          storage_path: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          completed_at?: string | null
          created_at?: string
          download_expires_at?: string | null
          error?: string | null
          id?: string
          kind: string
          requested_at?: string
          status?: string
          storage_path?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          download_expires_at?: string | null
          error?: string | null
          id?: string
          kind?: string
          requested_at?: string
          status?: string
          storage_path?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      marketplace_channel_mappings: {
        Row: {
          channel_id: string
          channel_name: string
          connection_id: string
          created_at: string
          enabled: boolean
          id: string
          user_id: string
        }
        Insert: {
          channel_id: string
          channel_name: string
          connection_id: string
          created_at?: string
          enabled?: boolean
          id?: string
          user_id: string
        }
        Update: {
          channel_id?: string
          channel_name?: string
          connection_id?: string
          created_at?: string
          enabled?: boolean
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_channel_mappings_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_connection_tests: {
        Row: {
          account_label: string | null
          checks: Json
          connection_id: string
          created_at: string
          duration_ms: number
          finished_at: string
          id: string
          ok: boolean
          platform: string
          started_at: string
          summary: string
          user_id: string
        }
        Insert: {
          account_label?: string | null
          checks?: Json
          connection_id: string
          created_at?: string
          duration_ms?: number
          finished_at?: string
          id?: string
          ok?: boolean
          platform: string
          started_at?: string
          summary?: string
          user_id: string
        }
        Update: {
          account_label?: string | null
          checks?: Json
          connection_id?: string
          created_at?: string
          duration_ms?: number
          finished_at?: string
          id?: string
          ok?: boolean
          platform?: string
          started_at?: string
          summary?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_connection_tests_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_connections: {
        Row: {
          account_label: string
          auto_sync_paused: boolean
          auto_sync_paused_at: string | null
          auto_sync_paused_by: string | null
          auto_sync_paused_reason: string | null
          created_at: string
          credentials: Json
          error_message: string | null
          id: string
          last_sync_at: string | null
          platform: Database["public"]["Enums"]["marketplace_platform"]
          status: Database["public"]["Enums"]["marketplace_status"]
          updated_at: string
          user_id: string
        }
        Insert: {
          account_label: string
          auto_sync_paused?: boolean
          auto_sync_paused_at?: string | null
          auto_sync_paused_by?: string | null
          auto_sync_paused_reason?: string | null
          created_at?: string
          credentials?: Json
          error_message?: string | null
          id?: string
          last_sync_at?: string | null
          platform: Database["public"]["Enums"]["marketplace_platform"]
          status?: Database["public"]["Enums"]["marketplace_status"]
          updated_at?: string
          user_id: string
        }
        Update: {
          account_label?: string
          auto_sync_paused?: boolean
          auto_sync_paused_at?: string | null
          auto_sync_paused_by?: string | null
          auto_sync_paused_reason?: string | null
          created_at?: string
          credentials?: Json
          error_message?: string | null
          id?: string
          last_sync_at?: string | null
          platform?: Database["public"]["Enums"]["marketplace_platform"]
          status?: Database["public"]["Enums"]["marketplace_status"]
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      marketplace_maintenance_windows: {
        Row: {
          connection_id: string
          created_at: string
          created_by: string | null
          ends_at: string
          id: string
          reason: string | null
          starts_at: string
          suppress_alerts: boolean
          suppress_retries: boolean
          updated_at: string
        }
        Insert: {
          connection_id: string
          created_at?: string
          created_by?: string | null
          ends_at: string
          id?: string
          reason?: string | null
          starts_at: string
          suppress_alerts?: boolean
          suppress_retries?: boolean
          updated_at?: string
        }
        Update: {
          connection_id?: string
          created_at?: string
          created_by?: string | null
          ends_at?: string
          id?: string
          reason?: string | null
          starts_at?: string
          suppress_alerts?: boolean
          suppress_retries?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_maintenance_windows_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_orders: {
        Row: {
          channel_id: string | null
          connection_id: string
          created_at: string
          currency: string | null
          customer_email: string | null
          customer_name: string | null
          external_id: string
          fees_amount: number
          gross_amount: number
          id: string
          items: Json
          net_amount: number | null
          ordered_at: string | null
          platform: string
          raw_payload: Json | null
          shipping_amount: number
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          channel_id?: string | null
          connection_id: string
          created_at?: string
          currency?: string | null
          customer_email?: string | null
          customer_name?: string | null
          external_id: string
          fees_amount?: number
          gross_amount?: number
          id?: string
          items?: Json
          net_amount?: number | null
          ordered_at?: string | null
          platform: string
          raw_payload?: Json | null
          shipping_amount?: number
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          channel_id?: string | null
          connection_id?: string
          created_at?: string
          currency?: string | null
          customer_email?: string | null
          customer_name?: string | null
          external_id?: string
          fees_amount?: number
          gross_amount?: number
          id?: string
          items?: Json
          net_amount?: number | null
          ordered_at?: string | null
          platform?: string
          raw_payload?: Json | null
          shipping_amount?: number
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_orders_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_products: {
        Row: {
          connection_id: string
          created_at: string
          external_id: string
          id: string
          image_url: string | null
          platform: string
          price: number
          raw_payload: Json | null
          sku: string | null
          status: string
          stock: number
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          connection_id: string
          created_at?: string
          external_id: string
          id?: string
          image_url?: string | null
          platform: string
          price?: number
          raw_payload?: Json | null
          sku?: string | null
          status?: string
          stock?: number
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          connection_id?: string
          created_at?: string
          external_id?: string
          id?: string
          image_url?: string | null
          platform?: string
          price?: number
          raw_payload?: Json | null
          sku?: string | null
          status?: string
          stock?: number
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_products_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_sales_alert_evaluations: {
        Row: {
          alert: boolean
          connection_id: string | null
          current_gross: number
          drop_pct: number
          evaluated_at: string
          id: string
          notification_channels: string[]
          notified: boolean
          platform: string
          previous_gross: number
          rule_id: string
          source: string
          threshold_pct: number
          user_id: string
          window_days: number
        }
        Insert: {
          alert?: boolean
          connection_id?: string | null
          current_gross?: number
          drop_pct?: number
          evaluated_at?: string
          id?: string
          notification_channels?: string[]
          notified?: boolean
          platform: string
          previous_gross?: number
          rule_id: string
          source?: string
          threshold_pct: number
          user_id: string
          window_days: number
        }
        Update: {
          alert?: boolean
          connection_id?: string | null
          current_gross?: number
          drop_pct?: number
          evaluated_at?: string
          id?: string
          notification_channels?: string[]
          notified?: boolean
          platform?: string
          previous_gross?: number
          rule_id?: string
          source?: string
          threshold_pct?: number
          user_id?: string
          window_days?: number
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_sales_alert_evaluations_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "marketplace_sales_alert_rules"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_sales_alert_rules: {
        Row: {
          check_interval_minutes: number
          connection_id: string | null
          created_at: string
          email_to: string | null
          enabled: boolean
          id: string
          last_drop_pct: number | null
          last_evaluated_at: string | null
          last_notified_at: string | null
          min_notify_interval_minutes: number
          next_run_at: string | null
          notify_email: boolean
          notify_slack: boolean
          platform: string
          threshold_pct: number
          updated_at: string
          user_id: string
          window_days: number
        }
        Insert: {
          check_interval_minutes?: number
          connection_id?: string | null
          created_at?: string
          email_to?: string | null
          enabled?: boolean
          id?: string
          last_drop_pct?: number | null
          last_evaluated_at?: string | null
          last_notified_at?: string | null
          min_notify_interval_minutes?: number
          next_run_at?: string | null
          notify_email?: boolean
          notify_slack?: boolean
          platform: string
          threshold_pct?: number
          updated_at?: string
          user_id: string
          window_days?: number
        }
        Update: {
          check_interval_minutes?: number
          connection_id?: string | null
          created_at?: string
          email_to?: string | null
          enabled?: boolean
          id?: string
          last_drop_pct?: number | null
          last_evaluated_at?: string | null
          last_notified_at?: string | null
          min_notify_interval_minutes?: number
          next_run_at?: string | null
          notify_email?: boolean
          notify_slack?: boolean
          platform?: string
          threshold_pct?: number
          updated_at?: string
          user_id?: string
          window_days?: number
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_sales_alert_rules_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_sync_alert_configs: {
        Row: {
          category: string
          created_at: string
          email_to: string | null
          enabled: boolean
          id: string
          min_severity: string
          platform: string
          slack_webhook_url: string | null
          threshold_24h: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          category: string
          created_at?: string
          email_to?: string | null
          enabled?: boolean
          id?: string
          min_severity?: string
          platform: string
          slack_webhook_url?: string | null
          threshold_24h?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          category?: string
          created_at?: string
          email_to?: string | null
          enabled?: boolean
          id?: string
          min_severity?: string
          platform?: string
          slack_webhook_url?: string | null
          threshold_24h?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      marketplace_sync_runs: {
        Row: {
          attempt: number
          connection_id: string
          duration_ms: number | null
          error_message: string | null
          finished_at: string | null
          id: string
          kind: string
          max_attempts: number
          next_retry_at: string | null
          orders_new: number
          orders_updated: number
          parent_run_id: string | null
          platform: string
          products_new: number
          products_updated: number
          started_at: string
          status: string
          user_id: string
        }
        Insert: {
          attempt?: number
          connection_id: string
          duration_ms?: number | null
          error_message?: string | null
          finished_at?: string | null
          id?: string
          kind?: string
          max_attempts?: number
          next_retry_at?: string | null
          orders_new?: number
          orders_updated?: number
          parent_run_id?: string | null
          platform: string
          products_new?: number
          products_updated?: number
          started_at?: string
          status?: string
          user_id: string
        }
        Update: {
          attempt?: number
          connection_id?: string
          duration_ms?: number | null
          error_message?: string | null
          finished_at?: string | null
          id?: string
          kind?: string
          max_attempts?: number
          next_retry_at?: string | null
          orders_new?: number
          orders_updated?: number
          parent_run_id?: string | null
          platform?: string
          products_new?: number
          products_updated?: number
          started_at?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_sync_runs_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_sync_runs_parent_run_id_fkey"
            columns: ["parent_run_id"]
            isOneToOne: false
            referencedRelation: "marketplace_sync_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_webhook_events: {
        Row: {
          connection_id: string | null
          error_message: string | null
          external_id: string | null
          headers: Json | null
          id: string
          payload: Json
          platform: string
          processed_at: string | null
          received_at: string
          signature_valid: boolean | null
          status: string
          topic: string | null
          user_id: string | null
        }
        Insert: {
          connection_id?: string | null
          error_message?: string | null
          external_id?: string | null
          headers?: Json | null
          id?: string
          payload: Json
          platform: string
          processed_at?: string | null
          received_at?: string
          signature_valid?: boolean | null
          status?: string
          topic?: string | null
          user_id?: string | null
        }
        Update: {
          connection_id?: string | null
          error_message?: string | null
          external_id?: string | null
          headers?: Json | null
          id?: string
          payload?: Json
          platform?: string
          processed_at?: string | null
          received_at?: string
          signature_valid?: boolean | null
          status?: string
          topic?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_webhook_events_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "marketplace_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      monitor_check_runs: {
        Row: {
          actor_id: string | null
          correlation_filter: string | null
          created_at: string
          duplicates: number
          id: string
          rate: number
          sample_correlation_ids: Json | null
          sample_event_ids: Json | null
          threshold: number
          triggered: boolean
          window_evaluated: number
        }
        Insert: {
          actor_id?: string | null
          correlation_filter?: string | null
          created_at?: string
          duplicates: number
          id?: string
          rate: number
          sample_correlation_ids?: Json | null
          sample_event_ids?: Json | null
          threshold: number
          triggered: boolean
          window_evaluated: number
        }
        Update: {
          actor_id?: string | null
          correlation_filter?: string | null
          created_at?: string
          duplicates?: number
          id?: string
          rate?: number
          sample_correlation_ids?: Json | null
          sample_event_ids?: Json | null
          threshold?: number
          triggered?: boolean
          window_evaluated?: number
        }
        Relationships: []
      }
      monitor_settings: {
        Row: {
          duplicate_threshold: number
          duplicate_window: number
          id: number
          monitor_shared_secret: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          duplicate_threshold?: number
          duplicate_window?: number
          id?: number
          monitor_shared_secret?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          duplicate_threshold?: number
          duplicate_window?: number
          id?: number
          monitor_shared_secret?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      notification_alert_thresholds: {
        Row: {
          cooldown_minutes: number
          enabled: boolean
          error_type_threshold: number
          error_window_minutes: number
          failed_threshold: number
          id: boolean
          pending_threshold: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          cooldown_minutes?: number
          enabled?: boolean
          error_type_threshold?: number
          error_window_minutes?: number
          failed_threshold?: number
          id?: boolean
          pending_threshold?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          cooldown_minutes?: number
          enabled?: boolean
          error_type_threshold?: number
          error_window_minutes?: number
          failed_threshold?: number
          id?: boolean
          pending_threshold?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      notification_attempt_log: {
        Row: {
          attempt_no: number
          backoff_ms: number | null
          correlation_id: string
          created_at: string
          error: string | null
          id: string
          kind: string | null
          next_attempt_at: string | null
          outcome: string
          queue_item_id: string | null
          source: string
          status_after: string | null
          user_id: string
        }
        Insert: {
          attempt_no?: number
          backoff_ms?: number | null
          correlation_id: string
          created_at?: string
          error?: string | null
          id?: string
          kind?: string | null
          next_attempt_at?: string | null
          outcome?: string
          queue_item_id?: string | null
          source?: string
          status_after?: string | null
          user_id: string
        }
        Update: {
          attempt_no?: number
          backoff_ms?: number | null
          correlation_id?: string
          created_at?: string
          error?: string | null
          id?: string
          kind?: string | null
          next_attempt_at?: string | null
          outcome?: string
          queue_item_id?: string | null
          source?: string
          status_after?: string | null
          user_id?: string
        }
        Relationships: []
      }
      notification_attempt_log_archive: {
        Row: {
          archived_at: string
          attempt_no: number | null
          backoff_ms: number | null
          correlation_id: string | null
          created_at: string
          error: string | null
          id: string
          kind: string | null
          next_attempt_at: string | null
          outcome: string | null
          queue_item_id: string | null
          source: string | null
          status_after: string | null
          user_id: string | null
        }
        Insert: {
          archived_at?: string
          attempt_no?: number | null
          backoff_ms?: number | null
          correlation_id?: string | null
          created_at: string
          error?: string | null
          id: string
          kind?: string | null
          next_attempt_at?: string | null
          outcome?: string | null
          queue_item_id?: string | null
          source?: string | null
          status_after?: string | null
          user_id?: string | null
        }
        Update: {
          archived_at?: string
          attempt_no?: number | null
          backoff_ms?: number | null
          correlation_id?: string | null
          created_at?: string
          error?: string | null
          id?: string
          kind?: string | null
          next_attempt_at?: string | null
          outcome?: string | null
          queue_item_id?: string | null
          source?: string | null
          status_after?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      notification_delivery_attempts: {
        Row: {
          attempt: number
          channel: string
          created_at: string
          evaluation_id: string | null
          id: string
          kind: string
          last_error: string | null
          max_attempts: number
          next_retry_at: string | null
          payload: Json
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          attempt?: number
          channel: string
          created_at?: string
          evaluation_id?: string | null
          id?: string
          kind?: string
          last_error?: string | null
          max_attempts?: number
          next_retry_at?: string | null
          payload?: Json
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          attempt?: number
          channel?: string
          created_at?: string
          evaluation_id?: string | null
          id?: string
          kind?: string
          last_error?: string | null
          max_attempts?: number
          next_retry_at?: string | null
          payload?: Json
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      notification_export_jobs: {
        Row: {
          canceled_at: string | null
          content: string | null
          created_at: string
          error: string | null
          error_stack: string | null
          filters: Json
          finished_at: string | null
          format: string
          id: string
          progress: number
          row_count: number
          status: string
          total: number | null
          user_id: string
        }
        Insert: {
          canceled_at?: string | null
          content?: string | null
          created_at?: string
          error?: string | null
          error_stack?: string | null
          filters?: Json
          finished_at?: string | null
          format: string
          id?: string
          progress?: number
          row_count?: number
          status?: string
          total?: number | null
          user_id: string
        }
        Update: {
          canceled_at?: string | null
          content?: string | null
          created_at?: string
          error?: string | null
          error_stack?: string | null
          filters?: Json
          finished_at?: string | null
          format?: string
          id?: string
          progress?: number
          row_count?: number
          status?: string
          total?: number | null
          user_id?: string
        }
        Relationships: []
      }
      notification_job_runs: {
        Row: {
          correlations: string[]
          created_at: string
          error: string | null
          exhausted: number
          finished_at: string | null
          id: string
          notified: number
          requeued: number
          started_at: string
        }
        Insert: {
          correlations?: string[]
          created_at?: string
          error?: string | null
          exhausted?: number
          finished_at?: string | null
          id?: string
          notified?: number
          requeued?: number
          started_at?: string
        }
        Update: {
          correlations?: string[]
          created_at?: string
          error?: string | null
          exhausted?: number
          finished_at?: string | null
          id?: string
          notified?: number
          requeued?: number
          started_at?: string
        }
        Relationships: []
      }
      notification_job_runs_archive: {
        Row: {
          archived_at: string
          correlations: string[] | null
          created_at: string
          error: string | null
          exhausted: number | null
          finished_at: string | null
          id: string
          notified: number | null
          requeued: number | null
          started_at: string | null
        }
        Insert: {
          archived_at?: string
          correlations?: string[] | null
          created_at: string
          error?: string | null
          exhausted?: number | null
          finished_at?: string | null
          id: string
          notified?: number | null
          requeued?: number | null
          started_at?: string | null
        }
        Update: {
          archived_at?: string
          correlations?: string[] | null
          created_at?: string
          error?: string | null
          exhausted?: number | null
          finished_at?: string | null
          id?: string
          notified?: number | null
          requeued?: number | null
          started_at?: string | null
        }
        Relationships: []
      }
      notification_retry_claims: {
        Row: {
          attempts_in_window: number
          correlation_id: string
          created_at: string
          id: string
          idempotency_key: string | null
          last_result: Json
          last_run_at: string
          updated_at: string
          user_id: string
          window_started_at: string
        }
        Insert: {
          attempts_in_window?: number
          correlation_id: string
          created_at?: string
          id?: string
          idempotency_key?: string | null
          last_result?: Json
          last_run_at?: string
          updated_at?: string
          user_id: string
          window_started_at?: string
        }
        Update: {
          attempts_in_window?: number
          correlation_id?: string
          created_at?: string
          id?: string
          idempotency_key?: string | null
          last_result?: Json
          last_run_at?: string
          updated_at?: string
          user_id?: string
          window_started_at?: string
        }
        Relationships: []
      }
      notification_threshold_alerts: {
        Row: {
          correlation_id: string
          created_at: string
          deep_link: string | null
          error_type: string | null
          id: string
          metric: string
          observed: number
          recipients: number
          target_correlation_id: string | null
          threshold: number
        }
        Insert: {
          correlation_id: string
          created_at?: string
          deep_link?: string | null
          error_type?: string | null
          id?: string
          metric: string
          observed: number
          recipients?: number
          target_correlation_id?: string | null
          threshold: number
        }
        Update: {
          correlation_id?: string
          created_at?: string
          deep_link?: string | null
          error_type?: string | null
          id?: string
          metric?: string
          observed?: number
          recipients?: number
          target_correlation_id?: string | null
          threshold?: number
        }
        Relationships: []
      }
      pix_payment_events: {
        Row: {
          actor_user_id: string | null
          created_at: string
          event_type: string
          id: string
          message: string | null
          metadata: Json
          request_id: string
          user_id: string
        }
        Insert: {
          actor_user_id?: string | null
          created_at?: string
          event_type: string
          id?: string
          message?: string | null
          metadata?: Json
          request_id: string
          user_id: string
        }
        Update: {
          actor_user_id?: string | null
          created_at?: string
          event_type?: string
          id?: string
          message?: string | null
          metadata?: Json
          request_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pix_payment_events_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "pix_payment_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      pix_payment_requests: {
        Row: {
          amount_cents: number
          comprovante_url: string | null
          correlation_id: string | null
          created_at: string
          currency: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          id: string
          note: string | null
          payer_name: string | null
          pix_key: string
          plan_slug: string
          status: string
          txid: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          amount_cents: number
          comprovante_url?: string | null
          correlation_id?: string | null
          created_at?: string
          currency?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          id?: string
          note?: string | null
          payer_name?: string | null
          pix_key: string
          plan_slug: string
          status?: string
          txid?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          amount_cents?: number
          comprovante_url?: string | null
          correlation_id?: string | null
          created_at?: string
          currency?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          id?: string
          note?: string | null
          payer_name?: string | null
          pix_key?: string
          plan_slug?: string
          status?: string
          txid?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      pixel_events: {
        Row: {
          created_at: string
          event: string
          id: string
          ip_hash: string | null
          pixel_key: string
          props: Json
          referrer: string | null
          ua: string | null
          url: string | null
          utm: Json
          vid: string | null
        }
        Insert: {
          created_at?: string
          event: string
          id?: string
          ip_hash?: string | null
          pixel_key: string
          props?: Json
          referrer?: string | null
          ua?: string | null
          url?: string | null
          utm?: Json
          vid?: string | null
        }
        Update: {
          created_at?: string
          event?: string
          id?: string
          ip_hash?: string | null
          pixel_key?: string
          props?: Json
          referrer?: string | null
          ua?: string | null
          url?: string | null
          utm?: Json
          vid?: string | null
        }
        Relationships: []
      }
      plan_change_history: {
        Row: {
          action: string
          actor_user_id: string | null
          created_at: string
          delta_cents: number | null
          field: string | null
          id: string
          new_value: Json | null
          old_value: Json | null
          plan_id: string | null
          plan_slug: string
        }
        Insert: {
          action: string
          actor_user_id?: string | null
          created_at?: string
          delta_cents?: number | null
          field?: string | null
          id?: string
          new_value?: Json | null
          old_value?: Json | null
          plan_id?: string | null
          plan_slug: string
        }
        Update: {
          action?: string
          actor_user_id?: string | null
          created_at?: string
          delta_cents?: number | null
          field?: string | null
          id?: string
          new_value?: Json | null
          old_value?: Json | null
          plan_id?: string | null
          plan_slug?: string
        }
        Relationships: [
          {
            foreignKeyName: "plan_change_history_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "subscription_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      plan_sync_state: {
        Row: {
          id: number
          last_error: string | null
          last_result: Json | null
          last_run_at: string | null
          locked_at: string | null
          locked_by: string | null
          status: string
        }
        Insert: {
          id?: number
          last_error?: string | null
          last_result?: Json | null
          last_run_at?: string | null
          locked_at?: string | null
          locked_by?: string | null
          status?: string
        }
        Update: {
          id?: number
          last_error?: string | null
          last_result?: Json | null
          last_run_at?: string | null
          locked_at?: string | null
          locked_by?: string | null
          status?: string
        }
        Relationships: []
      }
      promotional_free_windows: {
        Row: {
          active: boolean
          created_at: string
          created_by: string | null
          ends_at: string
          id: string
          plan_slug: string
          public_label: string | null
          reason: string
          starts_at: string
          updated_at: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          ends_at: string
          id?: string
          plan_slug: string
          public_label?: string | null
          reason: string
          starts_at: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          created_by?: string | null
          ends_at?: string
          id?: string
          plan_slug?: string
          public_label?: string | null
          reason?: string
          starts_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      pwa_settings: {
        Row: {
          background_color: string
          description: string
          icon_url: string
          id: boolean
          name: string
          short_name: string
          theme_color: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          background_color?: string
          description?: string
          icon_url?: string
          id?: boolean
          name?: string
          short_name?: string
          theme_color?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          background_color?: string
          description?: string
          icon_url?: string
          id?: boolean
          name?: string
          short_name?: string
          theme_color?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      recon_fix_audit: {
        Row: {
          actor_email: string | null
          actor_user_id: string
          correlation_id: string
          created_at: string
          divergences_found: number
          divergences_remaining: number | null
          duration_ms: number | null
          error: string | null
          id: string
          recompute_days: number | null
          result: string
          rows_upserted: number | null
          steps: Json
          window_days: number
        }
        Insert: {
          actor_email?: string | null
          actor_user_id: string
          correlation_id: string
          created_at?: string
          divergences_found?: number
          divergences_remaining?: number | null
          duration_ms?: number | null
          error?: string | null
          id?: string
          recompute_days?: number | null
          result?: string
          rows_upserted?: number | null
          steps?: Json
          window_days: number
        }
        Update: {
          actor_email?: string | null
          actor_user_id?: string
          correlation_id?: string
          created_at?: string
          divergences_found?: number
          divergences_remaining?: number | null
          duration_ms?: number | null
          error?: string | null
          id?: string
          recompute_days?: number | null
          result?: string
          rows_upserted?: number | null
          steps?: Json
          window_days?: number
        }
        Relationships: []
      }
      referral_codes: {
        Row: {
          code: string
          created_at: string
          user_id: string
        }
        Insert: {
          code: string
          created_at?: string
          user_id: string
        }
        Update: {
          code?: string
          created_at?: string
          user_id?: string
        }
        Relationships: []
      }
      referral_cycles: {
        Row: {
          achieved_count: number
          created_at: string
          ends_at: string
          goal: number
          id: string
          rewarded_at: string | null
          started_at: string
          status: string
          user_id: string
        }
        Insert: {
          achieved_count?: number
          created_at?: string
          ends_at: string
          goal?: number
          id?: string
          rewarded_at?: string | null
          started_at?: string
          status?: string
          user_id: string
        }
        Update: {
          achieved_count?: number
          created_at?: string
          ends_at?: string
          goal?: number
          id?: string
          rewarded_at?: string | null
          started_at?: string
          status?: string
          user_id?: string
        }
        Relationships: []
      }
      referral_invites: {
        Row: {
          code: string
          expires_at: string
          issued_at: string
          referrer_user_id: string
          token: string
          used_at: string | null
          used_by: string | null
        }
        Insert: {
          code: string
          expires_at: string
          issued_at?: string
          referrer_user_id: string
          token: string
          used_at?: string | null
          used_by?: string | null
        }
        Update: {
          code?: string
          expires_at?: string
          issued_at?: string
          referrer_user_id?: string
          token?: string
          used_at?: string | null
          used_by?: string | null
        }
        Relationships: []
      }
      referral_rewards: {
        Row: {
          cycle_id: string | null
          granted_at: string
          id: string
          months: number
          notes: string | null
          referrals_count: number
          user_id: string
        }
        Insert: {
          cycle_id?: string | null
          granted_at?: string
          id?: string
          months?: number
          notes?: string | null
          referrals_count?: number
          user_id: string
        }
        Update: {
          cycle_id?: string | null
          granted_at?: string
          id?: string
          months?: number
          notes?: string | null
          referrals_count?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "referral_rewards_cycle_id_fkey"
            columns: ["cycle_id"]
            isOneToOne: false
            referencedRelation: "referral_cycles"
            referencedColumns: ["id"]
          },
        ]
      }
      referral_signups: {
        Row: {
          code: string
          counted: boolean
          created_at: string
          id: string
          invite_token: string | null
          reason: string | null
          referred_user_id: string
          referrer_user_id: string
          validated_at: string
        }
        Insert: {
          code: string
          counted?: boolean
          created_at?: string
          id?: string
          invite_token?: string | null
          reason?: string | null
          referred_user_id: string
          referrer_user_id: string
          validated_at?: string
        }
        Update: {
          code?: string
          counted?: boolean
          created_at?: string
          id?: string
          invite_token?: string | null
          reason?: string | null
          referred_user_id?: string
          referrer_user_id?: string
          validated_at?: string
        }
        Relationships: []
      }
      report_download_links: {
        Row: {
          attempt_index: number | null
          correlation_id: string
          expires_at: string
          issued_at: string
          max_uses: number
          rotated_from: string | null
          token: string
          used_at: string | null
          user_id: string
          uses: number
        }
        Insert: {
          attempt_index?: number | null
          correlation_id: string
          expires_at: string
          issued_at?: string
          max_uses?: number
          rotated_from?: string | null
          token: string
          used_at?: string | null
          user_id: string
          uses?: number
        }
        Update: {
          attempt_index?: number | null
          correlation_id?: string
          expires_at?: string
          issued_at?: string
          max_uses?: number
          rotated_from?: string | null
          token?: string
          used_at?: string | null
          user_id?: string
          uses?: number
        }
        Relationships: []
      }
      retention_alert_audit: {
        Row: {
          action: string
          actor_email: string | null
          actor_id: string
          channel: string | null
          correlation_id: string | null
          created_at: string
          details: string | null
          id: string
          payload: Json
          target_ids: string[]
          updated_at: string
        }
        Insert: {
          action: string
          actor_email?: string | null
          actor_id: string
          channel?: string | null
          correlation_id?: string | null
          created_at?: string
          details?: string | null
          id?: string
          payload?: Json
          target_ids?: string[]
          updated_at?: string
        }
        Update: {
          action?: string
          actor_email?: string | null
          actor_id?: string
          channel?: string | null
          correlation_id?: string | null
          created_at?: string
          details?: string | null
          id?: string
          payload?: Json
          target_ids?: string[]
          updated_at?: string
        }
        Relationships: []
      }
      retention_alert_dispatches: {
        Row: {
          attempt_no: number
          channel: string
          correlation_id: string
          created_at: string
          error: string | null
          error_summary: string | null
          group_key: string
          id: string
          occurrences: number
          ok: boolean
          payload: Json
          run_id: string | null
          severity: string
          simulated: boolean
          suppressed_reason: string | null
        }
        Insert: {
          attempt_no?: number
          channel: string
          correlation_id: string
          created_at?: string
          error?: string | null
          error_summary?: string | null
          group_key: string
          id?: string
          occurrences?: number
          ok?: boolean
          payload?: Json
          run_id?: string | null
          severity: string
          simulated?: boolean
          suppressed_reason?: string | null
        }
        Update: {
          attempt_no?: number
          channel?: string
          correlation_id?: string
          created_at?: string
          error?: string | null
          error_summary?: string | null
          group_key?: string
          id?: string
          occurrences?: number
          ok?: boolean
          payload?: Json
          run_id?: string | null
          severity?: string
          simulated?: boolean
          suppressed_reason?: string | null
        }
        Relationships: []
      }
      retention_alert_retry_queue: {
        Row: {
          attempt_no: number
          backoff_ms: number
          body: string
          channel: string
          correlation_id: string
          created_at: string
          dispatch_id: string | null
          group_key: string
          id: string
          last_error: string | null
          max_attempts: number
          next_attempt_at: string
          payload: Json
          run_id: string | null
          severity: string
          simulated: boolean
          status: string
          subject: string
          updated_at: string
        }
        Insert: {
          attempt_no?: number
          backoff_ms?: number
          body?: string
          channel: string
          correlation_id: string
          created_at?: string
          dispatch_id?: string | null
          group_key?: string
          id?: string
          last_error?: string | null
          max_attempts?: number
          next_attempt_at?: string
          payload?: Json
          run_id?: string | null
          severity?: string
          simulated?: boolean
          status?: string
          subject?: string
          updated_at?: string
        }
        Update: {
          attempt_no?: number
          backoff_ms?: number
          body?: string
          channel?: string
          correlation_id?: string
          created_at?: string
          dispatch_id?: string | null
          group_key?: string
          id?: string
          last_error?: string | null
          max_attempts?: number
          next_attempt_at?: string
          payload?: Json
          run_id?: string | null
          severity?: string
          simulated?: boolean
          status?: string
          subject?: string
          updated_at?: string
        }
        Relationships: []
      }
      retention_alert_settings: {
        Row: {
          admin_base_url: string | null
          cooldown_minutes: number
          created_at: string
          email_to: string | null
          enabled: boolean
          failure_threshold: number
          group_window_minutes: number
          id: string
          internal_enabled: boolean
          min_severity: string
          slack_webhook_url: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          admin_base_url?: string | null
          cooldown_minutes?: number
          created_at?: string
          email_to?: string | null
          enabled?: boolean
          failure_threshold?: number
          group_window_minutes?: number
          id?: string
          internal_enabled?: boolean
          min_severity?: string
          slack_webhook_url?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          admin_base_url?: string | null
          cooldown_minutes?: number
          created_at?: string
          email_to?: string | null
          enabled?: boolean
          failure_threshold?: number
          group_window_minutes?: number
          id?: string
          internal_enabled?: boolean
          min_severity?: string
          slack_webhook_url?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      retention_cleanup_runs: {
        Row: {
          actor_id: string | null
          correlation_id: string
          created_at: string
          deleted_total: number
          duration_ms: number
          error: string | null
          finished_at: string | null
          id: string
          metrics: Json
          rerun_of: string | null
          source: string
          started_at: string
          status: string
          tables_failed: number
          tables_ok: number
        }
        Insert: {
          actor_id?: string | null
          correlation_id: string
          created_at?: string
          deleted_total?: number
          duration_ms?: number
          error?: string | null
          finished_at?: string | null
          id?: string
          metrics?: Json
          rerun_of?: string | null
          source?: string
          started_at?: string
          status?: string
          tables_failed?: number
          tables_ok?: number
        }
        Update: {
          actor_id?: string | null
          correlation_id?: string
          created_at?: string
          deleted_total?: number
          duration_ms?: number
          error?: string | null
          finished_at?: string | null
          id?: string
          metrics?: Json
          rerun_of?: string | null
          source?: string
          started_at?: string
          status?: string
          tables_failed?: number
          tables_ok?: number
        }
        Relationships: []
      }
      retention_export_jobs: {
        Row: {
          content: string | null
          content_sha256: string | null
          correlation_id: string
          created_at: string
          download_count: number
          error: string | null
          expires_at: string
          filename: string | null
          filters: Json
          finished_at: string | null
          format: string
          id: string
          last_download_at: string | null
          pages: number
          rows_count: number
          scope: string
          size_bytes: number
          started_at: string | null
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          content?: string | null
          content_sha256?: string | null
          correlation_id: string
          created_at?: string
          download_count?: number
          error?: string | null
          expires_at?: string
          filename?: string | null
          filters?: Json
          finished_at?: string | null
          format?: string
          id?: string
          last_download_at?: string | null
          pages?: number
          rows_count?: number
          scope?: string
          size_bytes?: number
          started_at?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          content?: string | null
          content_sha256?: string | null
          correlation_id?: string
          created_at?: string
          download_count?: number
          error?: string | null
          expires_at?: string
          filename?: string | null
          filters?: Json
          finished_at?: string | null
          format?: string
          id?: string
          last_download_at?: string | null
          pages?: number
          rows_count?: number
          scope?: string
          size_bytes?: number
          started_at?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      retention_rerun_claims: {
        Row: {
          claim_key: string
          correlation_id: string | null
          created_at: string
          id: string
          result: Json | null
          run_id: string
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          claim_key: string
          correlation_id?: string | null
          created_at?: string
          id?: string
          result?: Json | null
          run_id: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          claim_key?: string
          correlation_id?: string | null
          created_at?: string
          id?: string
          result?: Json | null
          run_id?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      retention_settings: {
        Row: {
          audit_days: number
          created_at: string
          delivery_attempts_days: number
          enabled: boolean
          export_jobs_days: number
          fiscal_documents_days: number
          id: string
          last_run_at: string | null
          last_run_summary: Json | null
          notification_attempts_days: number
          notification_job_runs_days: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          audit_days?: number
          created_at?: string
          delivery_attempts_days?: number
          enabled?: boolean
          export_jobs_days?: number
          fiscal_documents_days?: number
          id?: string
          last_run_at?: string | null
          last_run_summary?: Json | null
          notification_attempts_days?: number
          notification_job_runs_days?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          audit_days?: number
          created_at?: string
          delivery_attempts_days?: number
          enabled?: boolean
          export_jobs_days?: number
          fiscal_documents_days?: number
          id?: string
          last_run_at?: string | null
          last_run_summary?: Json | null
          notification_attempts_days?: number
          notification_job_runs_days?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      rollup_notifications: {
        Row: {
          alert_id: string | null
          channel: string
          created_at: string
          detail: string | null
          duration_ms: number | null
          error: string | null
          id: string
          kind: string
          payload: Json | null
          requeue_link: string | null
          status: string
          target: string | null
        }
        Insert: {
          alert_id?: string | null
          channel: string
          created_at?: string
          detail?: string | null
          duration_ms?: number | null
          error?: string | null
          id?: string
          kind: string
          payload?: Json | null
          requeue_link?: string | null
          status?: string
          target?: string | null
        }
        Update: {
          alert_id?: string | null
          channel?: string
          created_at?: string
          detail?: string | null
          duration_ms?: number | null
          error?: string | null
          id?: string
          kind?: string
          payload?: Json | null
          requeue_link?: string | null
          status?: string
          target?: string | null
        }
        Relationships: []
      }
      rollup_notify_settings: {
        Row: {
          admin_base_url: string | null
          base_backoff_seconds: number
          cooldown_minutes: number
          enabled: boolean
          id: string
          internal_enabled: boolean
          max_retries: number
          slack_webhook_url: string | null
          updated_at: string
          updated_by: string | null
          webhook_url: string | null
        }
        Insert: {
          admin_base_url?: string | null
          base_backoff_seconds?: number
          cooldown_minutes?: number
          enabled?: boolean
          id?: string
          internal_enabled?: boolean
          max_retries?: number
          slack_webhook_url?: string | null
          updated_at?: string
          updated_by?: string | null
          webhook_url?: string | null
        }
        Update: {
          admin_base_url?: string | null
          base_backoff_seconds?: number
          cooldown_minutes?: number
          enabled?: boolean
          id?: string
          internal_enabled?: boolean
          max_retries?: number
          slack_webhook_url?: string | null
          updated_at?: string
          updated_by?: string | null
          webhook_url?: string | null
        }
        Relationships: []
      }
      rollup_retry_attempts: {
        Row: {
          actor_user_id: string | null
          alert_id: string | null
          attempt_no: number
          backoff_ms: number
          created_at: string
          duration_ms: number | null
          error: string | null
          id: string
          job_kind: string
          job_ref: string | null
          last_error: string | null
          next_attempt_at: string | null
          outcome: string | null
          status: string
        }
        Insert: {
          actor_user_id?: string | null
          alert_id?: string | null
          attempt_no?: number
          backoff_ms?: number
          created_at?: string
          duration_ms?: number | null
          error?: string | null
          id?: string
          job_kind: string
          job_ref?: string | null
          last_error?: string | null
          next_attempt_at?: string | null
          outcome?: string | null
          status?: string
        }
        Update: {
          actor_user_id?: string | null
          alert_id?: string | null
          attempt_no?: number
          backoff_ms?: number
          created_at?: string
          duration_ms?: number | null
          error?: string | null
          id?: string
          job_kind?: string
          job_ref?: string | null
          last_error?: string | null
          next_attempt_at?: string | null
          outcome?: string | null
          status?: string
        }
        Relationships: []
      }
      rollup_sla_alerts: {
        Row: {
          ack_actor_email: string | null
          ack_ip: string | null
          ack_note: string | null
          ack_source: string | null
          ack_timezone: string | null
          ack_tz_offset_minutes: number | null
          ack_user_agent: string | null
          acknowledged: boolean
          acknowledged_at: string | null
          acknowledged_by: string | null
          condition: string
          created_at: string
          id: string
          observed_delay_hours: number | null
          observed_failure_rate_pct: number | null
          profile_id: string | null
          profile_name: string
          resolution_note: string | null
          resolve_actor_email: string | null
          resolve_ip: string | null
          resolve_source: string | null
          resolve_timezone: string | null
          resolve_tz_offset_minutes: number | null
          resolve_user_agent: string | null
          resolved: boolean
          resolved_at: string | null
          resolved_by: string | null
          rollup_kind: string
          scope_campaign: string | null
          scope_source: string | null
          severity: string
          threshold_delay_hours: number | null
          threshold_failure_rate_pct: number | null
          trigger: string
          window_days: number | null
        }
        Insert: {
          ack_actor_email?: string | null
          ack_ip?: string | null
          ack_note?: string | null
          ack_source?: string | null
          ack_timezone?: string | null
          ack_tz_offset_minutes?: number | null
          ack_user_agent?: string | null
          acknowledged?: boolean
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          condition: string
          created_at?: string
          id?: string
          observed_delay_hours?: number | null
          observed_failure_rate_pct?: number | null
          profile_id?: string | null
          profile_name: string
          resolution_note?: string | null
          resolve_actor_email?: string | null
          resolve_ip?: string | null
          resolve_source?: string | null
          resolve_timezone?: string | null
          resolve_tz_offset_minutes?: number | null
          resolve_user_agent?: string | null
          resolved?: boolean
          resolved_at?: string | null
          resolved_by?: string | null
          rollup_kind?: string
          scope_campaign?: string | null
          scope_source?: string | null
          severity?: string
          threshold_delay_hours?: number | null
          threshold_failure_rate_pct?: number | null
          trigger: string
          window_days?: number | null
        }
        Update: {
          ack_actor_email?: string | null
          ack_ip?: string | null
          ack_note?: string | null
          ack_source?: string | null
          ack_timezone?: string | null
          ack_tz_offset_minutes?: number | null
          ack_user_agent?: string | null
          acknowledged?: boolean
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          condition?: string
          created_at?: string
          id?: string
          observed_delay_hours?: number | null
          observed_failure_rate_pct?: number | null
          profile_id?: string | null
          profile_name?: string
          resolution_note?: string | null
          resolve_actor_email?: string | null
          resolve_ip?: string | null
          resolve_source?: string | null
          resolve_timezone?: string | null
          resolve_tz_offset_minutes?: number | null
          resolve_user_agent?: string | null
          resolved?: boolean
          resolved_at?: string | null
          resolved_by?: string | null
          rollup_kind?: string
          scope_campaign?: string | null
          scope_source?: string | null
          severity?: string
          threshold_delay_hours?: number | null
          threshold_failure_rate_pct?: number | null
          trigger?: string
          window_days?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "rollup_sla_alerts_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "rollup_sla_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      rollup_sla_profile_versions: {
        Row: {
          actor_email: string | null
          actor_user_id: string | null
          change_note: string | null
          created_at: string
          id: string
          profile_id: string
          snapshot: Json
          version: number
        }
        Insert: {
          actor_email?: string | null
          actor_user_id?: string | null
          change_note?: string | null
          created_at?: string
          id?: string
          profile_id: string
          snapshot: Json
          version: number
        }
        Update: {
          actor_email?: string | null
          actor_user_id?: string | null
          change_note?: string | null
          created_at?: string
          id?: string
          profile_id?: string
          snapshot?: Json
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "rollup_sla_profile_versions_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "rollup_sla_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      rollup_sla_profiles: {
        Row: {
          active: boolean
          alerts_enabled: boolean
          cooldown_minutes: number
          created_at: string
          created_by: string | null
          id: string
          max_delay_hours: number
          max_failure_rate_pct: number
          name: string
          notify_channels: string[]
          notify_email: string | null
          notify_slack_webhook: string | null
          notify_webhook_url: string | null
          rollup_kind: string
          scope_campaign: string | null
          scope_source: string | null
          target_hour_utc: number
          updated_at: string
          version: number
          window_days: number
        }
        Insert: {
          active?: boolean
          alerts_enabled?: boolean
          cooldown_minutes?: number
          created_at?: string
          created_by?: string | null
          id?: string
          max_delay_hours?: number
          max_failure_rate_pct?: number
          name: string
          notify_channels?: string[]
          notify_email?: string | null
          notify_slack_webhook?: string | null
          notify_webhook_url?: string | null
          rollup_kind?: string
          scope_campaign?: string | null
          scope_source?: string | null
          target_hour_utc?: number
          updated_at?: string
          version?: number
          window_days?: number
        }
        Update: {
          active?: boolean
          alerts_enabled?: boolean
          cooldown_minutes?: number
          created_at?: string
          created_by?: string | null
          id?: string
          max_delay_hours?: number
          max_failure_rate_pct?: number
          name?: string
          notify_channels?: string[]
          notify_email?: string | null
          notify_slack_webhook?: string | null
          notify_webhook_url?: string | null
          rollup_kind?: string
          scope_campaign?: string | null
          scope_source?: string | null
          target_hour_utc?: number
          updated_at?: string
          version?: number
          window_days?: number
        }
        Relationships: []
      }
      security_baseline_ref: {
        Row: {
          correlation_id: string | null
          created_at: string
          id: string
          mode: string
          note: string | null
          run_id: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          correlation_id?: string | null
          created_at?: string
          id?: string
          mode?: string
          note?: string | null
          run_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          correlation_id?: string | null
          created_at?: string
          id?: string
          mode?: string
          note?: string | null
          run_id?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "security_baseline_ref_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "security_scan_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      security_exceptions: {
        Row: {
          active: boolean
          created_at: string
          decided_at: string
          decided_by: string | null
          finding_name: string | null
          id: string
          internal_id: string
          migration_path: string | null
          migration_url: string | null
          notes: string | null
          notes_updated_at: string | null
          notes_updated_by: string | null
          rationale: string
          scanner_name: string
          updated_at: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          decided_at?: string
          decided_by?: string | null
          finding_name?: string | null
          id?: string
          internal_id: string
          migration_path?: string | null
          migration_url?: string | null
          notes?: string | null
          notes_updated_at?: string | null
          notes_updated_by?: string | null
          rationale: string
          scanner_name: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          decided_at?: string
          decided_by?: string | null
          finding_name?: string | null
          id?: string
          internal_id?: string
          migration_path?: string | null
          migration_url?: string | null
          notes?: string | null
          notes_updated_at?: string | null
          notes_updated_by?: string | null
          rationale?: string
          scanner_name?: string
          updated_at?: string
        }
        Relationships: []
      }
      security_finding_baseline: {
        Row: {
          created_at: string
          id: string
          internal_id: string
          migration_path: string | null
          note: string | null
          recorded_by: string | null
          scanner_name: string
          state: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          internal_id: string
          migration_path?: string | null
          note?: string | null
          recorded_by?: string | null
          scanner_name: string
          state?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          internal_id?: string
          migration_path?: string | null
          note?: string | null
          recorded_by?: string | null
          scanner_name?: string
          state?: string
          updated_at?: string
        }
        Relationships: []
      }
      security_findings_log: {
        Row: {
          commit_sha: string | null
          created_at: string
          evidence_url: string | null
          finding_name: string | null
          handled_at: string
          handled_by: string | null
          id: string
          internal_id: string
          rationale: string | null
          scanner_name: string
          severity: string
          status: string
          updated_at: string
        }
        Insert: {
          commit_sha?: string | null
          created_at?: string
          evidence_url?: string | null
          finding_name?: string | null
          handled_at?: string
          handled_by?: string | null
          id?: string
          internal_id: string
          rationale?: string | null
          scanner_name: string
          severity?: string
          status: string
          updated_at?: string
        }
        Update: {
          commit_sha?: string | null
          created_at?: string
          evidence_url?: string | null
          finding_name?: string | null
          handled_at?: string
          handled_by?: string | null
          id?: string
          internal_id?: string
          rationale?: string | null
          scanner_name?: string
          severity?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      security_new_finding_alerts: {
        Row: {
          acknowledged_at: string | null
          acknowledged_by: string | null
          channels: Json
          correlation_id: string
          created_at: string
          finding_name: string | null
          id: string
          internal_id: string
          scanner_name: string
          severity: string
          updated_at: string
        }
        Insert: {
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          channels?: Json
          correlation_id: string
          created_at?: string
          finding_name?: string | null
          id?: string
          internal_id: string
          scanner_name: string
          severity?: string
          updated_at?: string
        }
        Update: {
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          channels?: Json
          correlation_id?: string
          created_at?: string
          finding_name?: string | null
          id?: string
          internal_id?: string
          scanner_name?: string
          severity?: string
          updated_at?: string
        }
        Relationships: []
      }
      security_notify_deliveries: {
        Row: {
          actor_id: string | null
          attempt: number
          channel: string
          correlation_id: string
          created_at: string
          error: string | null
          http_status: number | null
          id: string
          internal_ids: string[]
          kind: string
          payload: Json
          replay_of: string | null
          status: string
          target: string | null
          updated_at: string
        }
        Insert: {
          actor_id?: string | null
          attempt?: number
          channel: string
          correlation_id: string
          created_at?: string
          error?: string | null
          http_status?: number | null
          id?: string
          internal_ids?: string[]
          kind: string
          payload?: Json
          replay_of?: string | null
          status?: string
          target?: string | null
          updated_at?: string
        }
        Update: {
          actor_id?: string | null
          attempt?: number
          channel?: string
          correlation_id?: string
          created_at?: string
          error?: string | null
          http_status?: number | null
          id?: string
          internal_ids?: string[]
          kind?: string
          payload?: Json
          replay_of?: string | null
          status?: string
          target?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      security_rescan_notify_prefs: {
        Row: {
          created_at: string
          email_address: string | null
          email_enabled: boolean
          frequency: string
          id: string
          internal_enabled: boolean
          last_notified_at: string | null
          min_severity: string
          quiet_days: number[]
          quiet_hours_end: number | null
          quiet_hours_start: number | null
          slack_enabled: boolean
          slack_webhook_url: string | null
          timezone: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          email_address?: string | null
          email_enabled?: boolean
          frequency?: string
          id?: string
          internal_enabled?: boolean
          last_notified_at?: string | null
          min_severity?: string
          quiet_days?: number[]
          quiet_hours_end?: number | null
          quiet_hours_start?: number | null
          slack_enabled?: boolean
          slack_webhook_url?: string | null
          timezone?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          email_address?: string | null
          email_enabled?: boolean
          frequency?: string
          id?: string
          internal_enabled?: boolean
          last_notified_at?: string | null
          min_severity?: string
          quiet_days?: number[]
          quiet_hours_end?: number | null
          quiet_hours_start?: number | null
          slack_enabled?: boolean
          slack_webhook_url?: string | null
          timezone?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      security_scan_runs: {
        Row: {
          accepted_findings: number
          correlation_id: string
          created_at: string
          finished_at: string | null
          id: string
          notes: string | null
          remaining_findings: number
          snapshot: Json
          source: string
          started_at: string
          status: string
          total_findings: number
          triggered_by: string | null
        }
        Insert: {
          accepted_findings?: number
          correlation_id: string
          created_at?: string
          finished_at?: string | null
          id?: string
          notes?: string | null
          remaining_findings?: number
          snapshot?: Json
          source?: string
          started_at?: string
          status?: string
          total_findings?: number
          triggered_by?: string | null
        }
        Update: {
          accepted_findings?: number
          correlation_id?: string
          created_at?: string
          finished_at?: string | null
          id?: string
          notes?: string | null
          remaining_findings?: number
          snapshot?: Json
          source?: string
          started_at?: string
          status?: string
          total_findings?: number
          triggered_by?: string | null
        }
        Relationships: []
      }
      security_scan_schedule: {
        Row: {
          created_at: string
          enabled: boolean
          frequency: string
          id: string
          last_run_at: string | null
          next_run_at: string | null
          notify_internal: boolean
          notify_slack: boolean
          notify_webhook: boolean
          timezone: string
          updated_at: string
          updated_by: string | null
          webhook_url: string | null
          window_end_hour: number
          window_start_hour: number
        }
        Insert: {
          created_at?: string
          enabled?: boolean
          frequency?: string
          id?: string
          last_run_at?: string | null
          next_run_at?: string | null
          notify_internal?: boolean
          notify_slack?: boolean
          notify_webhook?: boolean
          timezone?: string
          updated_at?: string
          updated_by?: string | null
          webhook_url?: string | null
          window_end_hour?: number
          window_start_hour?: number
        }
        Update: {
          created_at?: string
          enabled?: boolean
          frequency?: string
          id?: string
          last_run_at?: string | null
          next_run_at?: string | null
          notify_internal?: boolean
          notify_slack?: boolean
          notify_webhook?: boolean
          timezone?: string
          updated_at?: string
          updated_by?: string | null
          webhook_url?: string | null
          window_end_hour?: number
          window_start_hour?: number
        }
        Relationships: []
      }
      sla_bulk_claims: {
        Row: {
          action: string
          created_at: string
          dedupe_key: string
          finished_at: string | null
          id: string
          ids_count: number
          result: Json | null
          status: string
          user_id: string
          window_seconds: number
        }
        Insert: {
          action: string
          created_at?: string
          dedupe_key: string
          finished_at?: string | null
          id?: string
          ids_count?: number
          result?: Json | null
          status?: string
          user_id: string
          window_seconds?: number
        }
        Update: {
          action?: string
          created_at?: string
          dedupe_key?: string
          finished_at?: string | null
          id?: string
          ids_count?: number
          result?: Json | null
          status?: string
          user_id?: string
          window_seconds?: number
        }
        Relationships: []
      }
      stripe_batch_reprocess_jobs: {
        Row: {
          actor_id: string
          created_at: string
          finished_at: string | null
          force: boolean
          id: string
          ids: string[]
          processed_count: number
          results: Json
          status: string
          summary: Json | null
          total_count: number
          updated_at: string
        }
        Insert: {
          actor_id: string
          created_at?: string
          finished_at?: string | null
          force?: boolean
          id?: string
          ids: string[]
          processed_count?: number
          results?: Json
          status?: string
          summary?: Json | null
          total_count: number
          updated_at?: string
        }
        Update: {
          actor_id?: string
          created_at?: string
          finished_at?: string | null
          force?: boolean
          id?: string
          ids?: string[]
          processed_count?: number
          results?: Json
          status?: string
          summary?: Json | null
          total_count?: number
          updated_at?: string
        }
        Relationships: []
      }
      stripe_webhook_deliveries: {
        Row: {
          correlation_id: string
          created_at: string
          duplicate: boolean
          env: string
          error: string | null
          event_type: string | null
          headers: Json | null
          id: string
          metadata: Json | null
          outcome: string
          source: string
          stripe_event_id: string | null
        }
        Insert: {
          correlation_id: string
          created_at?: string
          duplicate?: boolean
          env: string
          error?: string | null
          event_type?: string | null
          headers?: Json | null
          id?: string
          metadata?: Json | null
          outcome: string
          source: string
          stripe_event_id?: string | null
        }
        Update: {
          correlation_id?: string
          created_at?: string
          duplicate?: boolean
          env?: string
          error?: string | null
          event_type?: string | null
          headers?: Json | null
          id?: string
          metadata?: Json | null
          outcome?: string
          source?: string
          stripe_event_id?: string | null
        }
        Relationships: []
      }
      subscription_events: {
        Row: {
          amount_cents: number | null
          correlation_id: string | null
          created_at: string
          currency: string | null
          duplicate: boolean
          event_type: string
          id: string
          plan_slug: string | null
          raw: Json | null
          reason: string | null
          status: string | null
          stripe_customer_id: string | null
          stripe_event_id: string | null
          stripe_subscription_id: string | null
          user_id: string | null
        }
        Insert: {
          amount_cents?: number | null
          correlation_id?: string | null
          created_at?: string
          currency?: string | null
          duplicate?: boolean
          event_type: string
          id?: string
          plan_slug?: string | null
          raw?: Json | null
          reason?: string | null
          status?: string | null
          stripe_customer_id?: string | null
          stripe_event_id?: string | null
          stripe_subscription_id?: string | null
          user_id?: string | null
        }
        Update: {
          amount_cents?: number | null
          correlation_id?: string | null
          created_at?: string
          currency?: string | null
          duplicate?: boolean
          event_type?: string
          id?: string
          plan_slug?: string | null
          raw?: Json | null
          reason?: string | null
          status?: string | null
          stripe_customer_id?: string | null
          stripe_event_id?: string | null
          stripe_subscription_id?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      subscription_plans: {
        Row: {
          active: boolean
          created_at: string
          currency: string
          description: string | null
          features: Json
          highlight: boolean
          id: string
          interval: string
          name: string
          price_cents: number
          slug: string
          sort_order: number
          stripe_price_id: string | null
          updated_at: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          currency?: string
          description?: string | null
          features?: Json
          highlight?: boolean
          id?: string
          interval?: string
          name: string
          price_cents?: number
          slug: string
          sort_order?: number
          stripe_price_id?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          currency?: string
          description?: string | null
          features?: Json
          highlight?: boolean
          id?: string
          interval?: string
          name?: string
          price_cents?: number
          slug?: string
          sort_order?: number
          stripe_price_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      tax_identities: {
        Row: {
          created_at: string
          document: string
          document_type: string
          id: string
          legal_name: string
          owner_user_id: string
          trade_name: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          document: string
          document_type: string
          id?: string
          legal_name: string
          owner_user_id: string
          trade_name?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          document?: string
          document_type?: string
          id?: string
          legal_name?: string
          owner_user_id?: string
          trade_name?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      telemetry_delivery_log: {
        Row: {
          attempts: number
          created_at: string
          event_name: string | null
          id: string
          last_error: string | null
          last_status: number | null
          ok: boolean
          provider: string
        }
        Insert: {
          attempts?: number
          created_at?: string
          event_name?: string | null
          id?: string
          last_error?: string | null
          last_status?: number | null
          ok: boolean
          provider: string
        }
        Update: {
          attempts?: number
          created_at?: string
          event_name?: string | null
          id?: string
          last_error?: string | null
          last_status?: number | null
          ok?: boolean
          provider?: string
        }
        Relationships: []
      }
      tracking_events: {
        Row: {
          behavior: Json
          campaign: string | null
          click_ids: Json
          content: string | null
          currency: string | null
          dedupe_key: string | null
          event_category: string
          event_name: string
          id: string
          ingest_source: string
          medium: string | null
          occurred_at: string
          page_path: string | null
          pixel_key: string | null
          props: Json
          received_at: string
          referrer: string | null
          session_id: string | null
          source: string
          term: string | null
          url: string | null
          value: number | null
          visitor_id: string | null
        }
        Insert: {
          behavior?: Json
          campaign?: string | null
          click_ids?: Json
          content?: string | null
          currency?: string | null
          dedupe_key?: string | null
          event_category?: string
          event_name: string
          id?: string
          ingest_source?: string
          medium?: string | null
          occurred_at?: string
          page_path?: string | null
          pixel_key?: string | null
          props?: Json
          received_at?: string
          referrer?: string | null
          session_id?: string | null
          source?: string
          term?: string | null
          url?: string | null
          value?: number | null
          visitor_id?: string | null
        }
        Update: {
          behavior?: Json
          campaign?: string | null
          click_ids?: Json
          content?: string | null
          currency?: string | null
          dedupe_key?: string | null
          event_category?: string
          event_name?: string
          id?: string
          ingest_source?: string
          medium?: string | null
          occurred_at?: string
          page_path?: string | null
          pixel_key?: string | null
          props?: Json
          received_at?: string
          referrer?: string | null
          session_id?: string | null
          source?: string
          term?: string | null
          url?: string | null
          value?: number | null
          visitor_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tracking_events_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "visitor_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tracking_events_visitor_id_fkey"
            columns: ["visitor_id"]
            isOneToOne: false
            referencedRelation: "visitors"
            referencedColumns: ["id"]
          },
        ]
      }
      trail_export_downloads: {
        Row: {
          actor_email: string | null
          actor_user_id: string
          bytes: number
          canceled_correlation_ids: string[]
          client_ip: string | null
          completed_correlation_ids: string[]
          content_sha256: string | null
          correlation_id: string
          created_at: string
          etag: string | null
          filters: Json
          format: string
          id: string
          include_archive: boolean
          limit_rows: number | null
          offset_rows: number
          rows_by_correlation: Json
          rows_returned: number
          status: string
          truncated: boolean
          user_agent: string | null
        }
        Insert: {
          actor_email?: string | null
          actor_user_id: string
          bytes?: number
          canceled_correlation_ids?: string[]
          client_ip?: string | null
          completed_correlation_ids?: string[]
          content_sha256?: string | null
          correlation_id: string
          created_at?: string
          etag?: string | null
          filters?: Json
          format?: string
          id?: string
          include_archive?: boolean
          limit_rows?: number | null
          offset_rows?: number
          rows_by_correlation?: Json
          rows_returned?: number
          status?: string
          truncated?: boolean
          user_agent?: string | null
        }
        Update: {
          actor_email?: string | null
          actor_user_id?: string
          bytes?: number
          canceled_correlation_ids?: string[]
          client_ip?: string | null
          completed_correlation_ids?: string[]
          content_sha256?: string | null
          correlation_id?: string
          created_at?: string
          etag?: string | null
          filters?: Json
          format?: string
          id?: string
          include_archive?: boolean
          limit_rows?: number | null
          offset_rows?: number
          rows_by_correlation?: Json
          rows_returned?: number
          status?: string
          truncated?: boolean
          user_agent?: string | null
        }
        Relationships: []
      }
      user_active_account: {
        Row: {
          account_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          account_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          account_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_active_account_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      user_notification_preferences: {
        Row: {
          created_at: string
          email_address: string | null
          email_enabled: boolean
          id: string
          max_per_day: number
          min_gap_minutes: number
          push_enabled: boolean
          quiet_days: number[] | null
          quiet_hours_end: number | null
          quiet_hours_start: number | null
          slack_enabled: boolean
          timezone: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          email_address?: string | null
          email_enabled?: boolean
          id?: string
          max_per_day?: number
          min_gap_minutes?: number
          push_enabled?: boolean
          quiet_days?: number[] | null
          quiet_hours_end?: number | null
          quiet_hours_start?: number | null
          slack_enabled?: boolean
          timezone?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          email_address?: string | null
          email_enabled?: boolean
          id?: string
          max_per_day?: number
          min_gap_minutes?: number
          push_enabled?: boolean
          quiet_days?: number[] | null
          quiet_hours_end?: number | null
          quiet_hours_start?: number | null
          slack_enabled?: boolean
          timezone?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_notification_send_log: {
        Row: {
          channel: string
          id: string
          kind: string
          sent_at: string
          user_id: string
        }
        Insert: {
          channel: string
          id?: string
          kind?: string
          sent_at?: string
          user_id: string
        }
        Update: {
          channel?: string
          id?: string
          kind?: string
          sent_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      user_subscriptions: {
        Row: {
          cancel_at_period_end: boolean
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          environment: string
          id: string
          metadata: Json
          plan_slug: string | null
          provider: string
          status: string
          stripe_customer_id: string | null
          stripe_price_id: string | null
          stripe_subscription_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          cancel_at_period_end?: boolean
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          environment?: string
          id?: string
          metadata?: Json
          plan_slug?: string | null
          provider?: string
          status?: string
          stripe_customer_id?: string | null
          stripe_price_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          cancel_at_period_end?: boolean
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          environment?: string
          id?: string
          metadata?: Json
          plan_slug?: string | null
          provider?: string
          status?: string
          stripe_customer_id?: string | null
          stripe_price_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      visitor_devices: {
        Row: {
          browser: string | null
          device_hash: string
          device_type: string | null
          first_seen_at: string
          id: string
          language: string | null
          last_seen_at: string
          os: string | null
          screen: string | null
          timezone: string | null
          ua: string | null
          visitor_id: string
        }
        Insert: {
          browser?: string | null
          device_hash: string
          device_type?: string | null
          first_seen_at?: string
          id?: string
          language?: string | null
          last_seen_at?: string
          os?: string | null
          screen?: string | null
          timezone?: string | null
          ua?: string | null
          visitor_id: string
        }
        Update: {
          browser?: string | null
          device_hash?: string
          device_type?: string | null
          first_seen_at?: string
          id?: string
          language?: string | null
          last_seen_at?: string
          os?: string | null
          screen?: string | null
          timezone?: string | null
          ua?: string | null
          visitor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "visitor_devices_visitor_id_fkey"
            columns: ["visitor_id"]
            isOneToOne: false
            referencedRelation: "visitors"
            referencedColumns: ["id"]
          },
        ]
      }
      visitor_fraud_state: {
        Row: {
          is_automated: boolean
          is_bot: boolean
          is_datacenter: boolean
          is_vpn: boolean
          reasons: Json
          risk_level: string
          trust_score: number
          updated_at: string
          visitor_id: string
        }
        Insert: {
          is_automated?: boolean
          is_bot?: boolean
          is_datacenter?: boolean
          is_vpn?: boolean
          reasons?: Json
          risk_level?: string
          trust_score?: number
          updated_at?: string
          visitor_id: string
        }
        Update: {
          is_automated?: boolean
          is_bot?: boolean
          is_datacenter?: boolean
          is_vpn?: boolean
          reasons?: Json
          risk_level?: string
          trust_score?: number
          updated_at?: string
          visitor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "visitor_fraud_state_visitor_id_fkey"
            columns: ["visitor_id"]
            isOneToOne: true
            referencedRelation: "visitors"
            referencedColumns: ["id"]
          },
        ]
      }
      visitor_identities: {
        Row: {
          created_at: string
          id: string
          kind: string
          source: string | null
          value: string
          visitor_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          kind: string
          source?: string | null
          value: string
          visitor_id: string
        }
        Update: {
          created_at?: string
          id?: string
          kind?: string
          source?: string | null
          value?: string
          visitor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "visitor_identities_visitor_id_fkey"
            columns: ["visitor_id"]
            isOneToOne: false
            referencedRelation: "visitors"
            referencedColumns: ["id"]
          },
        ]
      }
      visitor_scores: {
        Row: {
          breakdown: Json
          computed_at: string
          score: number
          tier: string
          visitor_id: string
        }
        Insert: {
          breakdown?: Json
          computed_at?: string
          score?: number
          tier?: string
          visitor_id: string
        }
        Update: {
          breakdown?: Json
          computed_at?: string
          score?: number
          tier?: string
          visitor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "visitor_scores_visitor_id_fkey"
            columns: ["visitor_id"]
            isOneToOne: true
            referencedRelation: "visitors"
            referencedColumns: ["id"]
          },
        ]
      }
      visitor_sessions: {
        Row: {
          campaign: string | null
          country: string | null
          duration_ms: number
          events_count: number
          id: string
          ip_hash: string | null
          landing_url: string | null
          last_event_at: string
          max_scroll_pct: number
          medium: string | null
          pages_count: number
          pixel_key: string | null
          referrer: string | null
          session_key: string
          source: string | null
          started_at: string
          ua: string | null
          visitor_id: string
        }
        Insert: {
          campaign?: string | null
          country?: string | null
          duration_ms?: number
          events_count?: number
          id?: string
          ip_hash?: string | null
          landing_url?: string | null
          last_event_at?: string
          max_scroll_pct?: number
          medium?: string | null
          pages_count?: number
          pixel_key?: string | null
          referrer?: string | null
          session_key: string
          source?: string | null
          started_at?: string
          ua?: string | null
          visitor_id: string
        }
        Update: {
          campaign?: string | null
          country?: string | null
          duration_ms?: number
          events_count?: number
          id?: string
          ip_hash?: string | null
          landing_url?: string | null
          last_event_at?: string
          max_scroll_pct?: number
          medium?: string | null
          pages_count?: number
          pixel_key?: string | null
          referrer?: string | null
          session_key?: string
          source?: string | null
          started_at?: string
          ua?: string | null
          visitor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "visitor_sessions_visitor_id_fkey"
            columns: ["visitor_id"]
            isOneToOne: false
            referencedRelation: "visitors"
            referencedColumns: ["id"]
          },
        ]
      }
      visitors: {
        Row: {
          created_at: string
          email: string | null
          events_count: number
          first_seen_at: string
          first_source: string | null
          id: string
          last_seen_at: string
          last_source: string | null
          max_scroll_pct: number
          media_ids: Json
          phone: string | null
          pixel_id: string | null
          pixel_key: string | null
          sessions_count: number
          total_time_ms: number
          updated_at: string
          visitor_key: string
        }
        Insert: {
          created_at?: string
          email?: string | null
          events_count?: number
          first_seen_at?: string
          first_source?: string | null
          id?: string
          last_seen_at?: string
          last_source?: string | null
          max_scroll_pct?: number
          media_ids?: Json
          phone?: string | null
          pixel_id?: string | null
          pixel_key?: string | null
          sessions_count?: number
          total_time_ms?: number
          updated_at?: string
          visitor_key: string
        }
        Update: {
          created_at?: string
          email?: string | null
          events_count?: number
          first_seen_at?: string
          first_source?: string | null
          id?: string
          last_seen_at?: string
          last_source?: string | null
          max_scroll_pct?: number
          media_ids?: Json
          phone?: string | null
          pixel_id?: string | null
          pixel_key?: string | null
          sessions_count?: number
          total_time_ms?: number
          updated_at?: string
          visitor_key?: string
        }
        Relationships: []
      }
      webhook_alert_config_audit: {
        Row: {
          action: string
          actor_email: string | null
          actor_ip: string | null
          actor_user_agent: string | null
          actor_user_id: string | null
          after_json: Json | null
          before_json: Json | null
          created_at: string
          entity: string
          entity_id: string | null
          id: string
          kind: string | null
          operation_id: string | null
          provider: string | null
          severity: string | null
          target_ip: string | null
        }
        Insert: {
          action: string
          actor_email?: string | null
          actor_ip?: string | null
          actor_user_agent?: string | null
          actor_user_id?: string | null
          after_json?: Json | null
          before_json?: Json | null
          created_at?: string
          entity: string
          entity_id?: string | null
          id?: string
          kind?: string | null
          operation_id?: string | null
          provider?: string | null
          severity?: string | null
          target_ip?: string | null
        }
        Update: {
          action?: string
          actor_email?: string | null
          actor_ip?: string | null
          actor_user_agent?: string | null
          actor_user_id?: string | null
          after_json?: Json | null
          before_json?: Json | null
          created_at?: string
          entity?: string
          entity_id?: string | null
          id?: string
          kind?: string | null
          operation_id?: string | null
          provider?: string | null
          severity?: string | null
          target_ip?: string | null
        }
        Relationships: []
      }
      webhook_alert_rules: {
        Row: {
          created_at: string
          created_by: string | null
          enabled: boolean
          id: string
          ip: string | null
          kind: string
          notify_email: boolean
          notify_slack: boolean
          provider: string | null
          severity: string
          threshold: number
          updated_at: string
          window_min: number
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          enabled?: boolean
          id?: string
          ip?: string | null
          kind: string
          notify_email?: boolean
          notify_slack?: boolean
          provider?: string | null
          severity?: string
          threshold: number
          updated_at?: string
          window_min?: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          enabled?: boolean
          id?: string
          ip?: string | null
          kind?: string
          notify_email?: boolean
          notify_slack?: boolean
          provider?: string | null
          severity?: string
          threshold?: number
          updated_at?: string
          window_min?: number
        }
        Relationships: []
      }
      webhook_event_reprocess_attempts: {
        Row: {
          actor_email: string | null
          actor_user_id: string | null
          correlation_id: string | null
          created_at: string
          duration_ms: number | null
          error: string | null
          event_id: string | null
          http_status: number | null
          id: string
          provider: string
          status: string
        }
        Insert: {
          actor_email?: string | null
          actor_user_id?: string | null
          correlation_id?: string | null
          created_at?: string
          duration_ms?: number | null
          error?: string | null
          event_id?: string | null
          http_status?: number | null
          id?: string
          provider: string
          status: string
        }
        Update: {
          actor_email?: string | null
          actor_user_id?: string | null
          correlation_id?: string | null
          created_at?: string
          duration_ms?: number | null
          error?: string | null
          event_id?: string | null
          http_status?: number | null
          id?: string
          provider?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "webhook_event_reprocess_attempts_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "webhook_events"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_events: {
        Row: {
          correlation_id: string | null
          id: string
          ip: string | null
          kind: string
          message: string | null
          occurred_at: string
          provider: string
        }
        Insert: {
          correlation_id?: string | null
          id?: string
          ip?: string | null
          kind: string
          message?: string | null
          occurred_at?: string
          provider: string
        }
        Update: {
          correlation_id?: string | null
          id?: string
          ip?: string | null
          kind?: string
          message?: string | null
          occurred_at?: string
          provider?: string
        }
        Relationships: []
      }
      webhook_idempotency: {
        Row: {
          expires_at: string
          id: string
          idempotency_key: string
          processed_at: string
          provider: string
        }
        Insert: {
          expires_at?: string
          id?: string
          idempotency_key: string
          processed_at?: string
          provider: string
        }
        Update: {
          expires_at?: string
          id?: string
          idempotency_key?: string
          processed_at?: string
          provider?: string
        }
        Relationships: []
      }
      webhook_notification_delivery_failures: {
        Row: {
          attempts: number
          channel: string
          first_failed_at: string
          id: string
          ip: string | null
          kind: string
          last_error: string | null
          last_failed_at: string
          operation_id: string | null
          provider: string | null
          resolved_at: string | null
          rule_id: string | null
        }
        Insert: {
          attempts?: number
          channel: string
          first_failed_at?: string
          id?: string
          ip?: string | null
          kind: string
          last_error?: string | null
          last_failed_at?: string
          operation_id?: string | null
          provider?: string | null
          resolved_at?: string | null
          rule_id?: string | null
        }
        Update: {
          attempts?: number
          channel?: string
          first_failed_at?: string
          id?: string
          ip?: string | null
          kind?: string
          last_error?: string | null
          last_failed_at?: string
          operation_id?: string | null
          provider?: string | null
          resolved_at?: string | null
          rule_id?: string | null
        }
        Relationships: []
      }
      webhook_notifications_sent: {
        Row: {
          channel: string
          count_in_window: number | null
          id: string
          ip: string | null
          kind: string
          message: string | null
          operation_id: string | null
          provider: string | null
          rule_id: string | null
          sent_at: string
          severity: string
          status: string
        }
        Insert: {
          channel: string
          count_in_window?: number | null
          id?: string
          ip?: string | null
          kind: string
          message?: string | null
          operation_id?: string | null
          provider?: string | null
          rule_id?: string | null
          sent_at?: string
          severity: string
          status: string
        }
        Update: {
          channel?: string
          count_in_window?: number | null
          id?: string
          ip?: string | null
          kind?: string
          message?: string | null
          operation_id?: string | null
          provider?: string | null
          rule_id?: string | null
          sent_at?: string
          severity?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "webhook_notifications_sent_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "webhook_alert_rules"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_rate_limits: {
        Row: {
          hit_at: string
          id: string
          ip: string
          provider: string
        }
        Insert: {
          hit_at?: string
          id?: string
          ip: string
          provider: string
        }
        Update: {
          hit_at?: string
          id?: string
          ip?: string
          provider?: string
        }
        Relationships: []
      }
      webhook_replay_audit: {
        Row: {
          actor_email: string | null
          actor_user_id: string | null
          actor_via: string
          correlation_id: string
          created_at: string
          duration_ms: number | null
          error: string | null
          failed_id: string | null
          finished_at: string | null
          http_status: number | null
          id: string
          idempotency_key: string | null
          provider: string
          result_detail: Json | null
          source: string
          started_at: string
          status: string | null
        }
        Insert: {
          actor_email?: string | null
          actor_user_id?: string | null
          actor_via?: string
          correlation_id: string
          created_at?: string
          duration_ms?: number | null
          error?: string | null
          failed_id?: string | null
          finished_at?: string | null
          http_status?: number | null
          id?: string
          idempotency_key?: string | null
          provider: string
          result_detail?: Json | null
          source?: string
          started_at?: string
          status?: string | null
        }
        Update: {
          actor_email?: string | null
          actor_user_id?: string | null
          actor_via?: string
          correlation_id?: string
          created_at?: string
          duration_ms?: number | null
          error?: string | null
          failed_id?: string | null
          finished_at?: string | null
          http_status?: number | null
          id?: string
          idempotency_key?: string | null
          provider?: string
          result_detail?: Json | null
          source?: string
          started_at?: string
          status?: string | null
        }
        Relationships: []
      }
      webhook_settings: {
        Row: {
          email_recipients: string[]
          hmac_alert_threshold: number
          hmac_alert_window_min: number
          id: string
          idempotency_ttl_ms: number
          min_severity: string
          notification_cooldown_min: number
          notifications_enabled: boolean
          persist_error_alert_threshold: number
          rate_max: number
          rate_window_ms: number
          recurring_failure_threshold: number
          singleton: boolean
          slack_webhook_url: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          email_recipients?: string[]
          hmac_alert_threshold?: number
          hmac_alert_window_min?: number
          id?: string
          idempotency_ttl_ms?: number
          min_severity?: string
          notification_cooldown_min?: number
          notifications_enabled?: boolean
          persist_error_alert_threshold?: number
          rate_max?: number
          rate_window_ms?: number
          recurring_failure_threshold?: number
          singleton?: boolean
          slack_webhook_url?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          email_recipients?: string[]
          hmac_alert_threshold?: number
          hmac_alert_window_min?: number
          id?: string
          idempotency_ttl_ms?: number
          min_severity?: string
          notification_cooldown_min?: number
          notifications_enabled?: boolean
          persist_error_alert_threshold?: number
          rate_max?: number
          rate_window_ms?: number
          recurring_failure_threshold?: number
          singleton?: boolean
          slack_webhook_url?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      marketplace_connections_admin: {
        Row: {
          account_label: string | null
          auto_sync_paused: boolean | null
          auto_sync_paused_at: string | null
          auto_sync_paused_by: string | null
          auto_sync_paused_reason: string | null
          created_at: string | null
          error_message: string | null
          id: string | null
          last_sync_at: string | null
          platform: Database["public"]["Enums"]["marketplace_platform"] | null
          status: Database["public"]["Enums"]["marketplace_status"] | null
          updated_at: string | null
          user_id: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      admin_cron_health: {
        Args: never
        Returns: {
          active: boolean
          failures_24h: number
          jobid: number
          jobname: string
          last_end: string
          last_start: string
          last_status: string
          runs_24h: number
          schedule: string
        }[]
      }
      admin_cron_recent_runs: {
        Args: { _jobid: number; _limit?: number }
        Returns: {
          end_time: string
          return_message: string
          runid: number
          start_time: string
          status: string
        }[]
      }
      archive_notification_history: {
        Args: { _attempts_days?: number; _job_runs_days?: number }
        Returns: {
          attempts_archived: number
          job_runs_archived: number
        }[]
      }
      campaign_reconciliation: {
        Args: { _days?: number }
        Returns: {
          day: string
          events_agg: number
          events_diff: number
          events_raw: number
          sessions_agg: number
          sessions_diff: number
          sessions_raw: number
          source: string
        }[]
      }
      can_batch_export: { Args: { _user_id: string }; Returns: boolean }
      can_signed_export: { Args: { _user_id: string }; Returns: boolean }
      check_export_rate_limit: {
        Args: {
          _format: string
          _max_attempts?: number
          _window_seconds?: number
        }
        Returns: {
          allowed: boolean
          attempts: number
          max_attempts: number
          retry_after_seconds: number
          window_seconds: number
        }[]
      }
      claim_export_audit: {
        Args: {
          _attempt: number
          _correlation_id: string
          _filters: Json
          _format: string
          _route: string
          _scope: string
        }
        Returns: {
          id: string
          reused: boolean
          started_at: string
          status: string
        }[]
      }
      export_health_stats: {
        Args: { _window_minutes?: number }
        Returns: {
          aborts: number
          avg_latency_ms: number
          errors: number
          failure_pct: number
          format: string
          p95_latency_ms: number
          partial: number
          rate_limited: number
          successes: number
          total: number
        }[]
      }
      has_account_role: {
        Args: {
          _account_id: string
          _role: Database["public"]["Enums"]["account_role"]
          _user_id: string
        }
        Returns: boolean
      }
      has_active_subscription: { Args: { _user_id: string }; Returns: boolean }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_account_member: {
        Args: { _account_id: string; _user_id: string }
        Returns: boolean
      }
      marketplace_connections_visible: {
        Args: never
        Returns: {
          account_label: string
          auto_sync_paused: boolean
          auto_sync_paused_at: string
          auto_sync_paused_by: string
          auto_sync_paused_reason: string
          created_at: string
          error_message: string
          id: string
          last_sync_at: string
          platform: Database["public"]["Enums"]["marketplace_platform"]
          status: Database["public"]["Enums"]["marketplace_status"]
          updated_at: string
          user_id: string
        }[]
      }
      purge_e2e_seed_data: {
        Args: never
        Returns: {
          attempts_removed: number
          checkpoints_removed: number
          status: string
        }[]
      }
      purge_export_audit: {
        Args: { _older_than_days?: number; _statuses?: string[] }
        Returns: number
      }
      referral_code_exists: { Args: { _code: string }; Returns: boolean }
      referral_invite_status: {
        Args: { _token: string }
        Returns: {
          code: string
          expires_at: string
          reason: string
          valid: boolean
        }[]
      }
      rollup_campaign_metrics: {
        Args: { _days?: number }
        Returns: {
          rows_upserted: number
          window_days: number
        }[]
      }
      rollup_campaign_metrics_range: {
        Args: { _from: string; _to: string }
        Returns: {
          day_from: string
          day_to: string
          rows_upserted: number
        }[]
      }
      show_limit: { Args: never; Returns: number }
      show_trgm: { Args: { "": string }; Returns: string[] }
    }
    Enums: {
      account_role: "owner" | "admin" | "member"
      app_role: "admin" | "user" | "viewer" | "operator"
      marketplace_platform:
        | "shopify"
        | "woocommerce"
        | "nuvemshop"
        | "hotmart"
        | "kiwify"
        | "eduzz"
        | "mercadolivre"
        | "shopee"
        | "amazon"
      marketplace_status: "pending" | "connected" | "error" | "disabled"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      account_role: ["owner", "admin", "member"],
      app_role: ["admin", "user", "viewer", "operator"],
      marketplace_platform: [
        "shopify",
        "woocommerce",
        "nuvemshop",
        "hotmart",
        "kiwify",
        "eduzz",
        "mercadolivre",
        "shopee",
        "amazon",
      ],
      marketplace_status: ["pending", "connected", "error", "disabled"],
    },
  },
} as const
