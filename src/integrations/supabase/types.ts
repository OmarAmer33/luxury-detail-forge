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
    PostgrestVersion: "14.17"
  }
  public: {
    Tables: {
      assistant_actions: {
        Row: {
          arguments: NonNullable<Json>
          conversation_id: string
          created_at: string
          id: string
          kind: string
          message_id: string | null
          owner_id: string
          permission: string
          reverses: string | null
          summary: string
          tool: string
          undo: Json | null
        }
        ComputedFields: never
        Insert: {
          arguments?: NonNullable<Json>
          conversation_id: string
          created_at?: string
          id?: string
          kind: string
          message_id?: string | null
          owner_id: string
          permission: string
          reverses?: string | null
          summary: string
          tool: string
          undo?: Json | null
        }
        Update: {
          arguments?: NonNullable<Json>
          conversation_id?: string
          created_at?: string
          id?: string
          kind?: string
          message_id?: string | null
          owner_id?: string
          permission?: string
          reverses?: string | null
          summary?: string
          tool?: string
          undo?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "assistant_actions_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "assistant_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assistant_actions_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "assistant_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assistant_actions_reverses_fkey"
            columns: ["reverses"]
            isOneToOne: true
            referencedRelation: "assistant_actions"
            referencedColumns: ["id"]
          },
        ]
      }
      assistant_confirmations: {
        Row: {
          actions: NonNullable<Json>
          answers: string | null
          conversation_id: string
          created_at: string
          id: string
          kind: string
          message_id: string | null
          owner_id: string
        }
        ComputedFields: never
        Insert: {
          actions?: NonNullable<Json>
          answers?: string | null
          conversation_id: string
          created_at?: string
          id?: string
          kind: string
          message_id?: string | null
          owner_id: string
        }
        Update: {
          actions?: NonNullable<Json>
          answers?: string | null
          conversation_id?: string
          created_at?: string
          id?: string
          kind?: string
          message_id?: string | null
          owner_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "assistant_confirmations_answers_fkey"
            columns: ["answers"]
            isOneToOne: true
            referencedRelation: "assistant_confirmations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assistant_confirmations_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "assistant_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assistant_confirmations_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "assistant_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      assistant_conversations: {
        Row: {
          channel: string
          id: string
          owner_id: string
          started_at: string
        }
        ComputedFields: never
        Insert: {
          channel: string
          id?: string
          owner_id: string
          started_at?: string
        }
        Update: {
          channel?: string
          id?: string
          owner_id?: string
          started_at?: string
        }
        Relationships: []
      }
      assistant_kept: {
        Row: {
          body: string
          conversation_id: string | null
          created_at: string
          customer_key: string | null
          customer_name: string | null
          due_at: string | null
          id: string
          kind: string
          owner_id: string
          removed_at: string | null
        }
        ComputedFields: never
        Insert: {
          body: string
          conversation_id?: string | null
          created_at?: string
          customer_key?: string | null
          customer_name?: string | null
          due_at?: string | null
          id?: string
          kind: string
          owner_id: string
          removed_at?: string | null
        }
        Update: {
          body?: string
          conversation_id?: string | null
          created_at?: string
          customer_key?: string | null
          customer_name?: string | null
          due_at?: string | null
          id?: string
          kind?: string
          owner_id?: string
          removed_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "assistant_kept_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "assistant_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      assistant_messages: {
        Row: {
          body: string
          conversation_id: string
          created_at: string
          id: string
          owner_id: string
          role: string
        }
        ComputedFields: never
        Insert: {
          body: string
          conversation_id: string
          created_at?: string
          id?: string
          owner_id: string
          role: string
        }
        Update: {
          body?: string
          conversation_id?: string
          created_at?: string
          id?: string
          owner_id?: string
          role?: string
        }
        Relationships: [
          {
            foreignKeyName: "assistant_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "assistant_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      assistant_requests: {
        Row: {
          asked: string
          closed_at: string | null
          closed_note: string | null
          conversation_id: string
          created_at: string
          id: string
          message_id: string | null
          noted_by: string
          owner_id: string
          state: string
          summary: string | null
        }
        ComputedFields: never
        Insert: {
          asked: string
          closed_at?: string | null
          closed_note?: string | null
          conversation_id: string
          created_at?: string
          id?: string
          message_id?: string | null
          noted_by: string
          owner_id: string
          state?: string
          summary?: string | null
        }
        Update: {
          asked?: string
          closed_at?: string | null
          closed_note?: string | null
          conversation_id?: string
          created_at?: string
          id?: string
          message_id?: string | null
          noted_by?: string
          owner_id?: string
          state?: string
          summary?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "assistant_requests_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "assistant_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assistant_requests_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "assistant_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      assistant_sends: {
        Row: {
          basis: string | null
          body: string
          channel: string
          conversation_id: string
          created_at: string
          detail: Json | null
          finished_at: string | null
          id: string
          kind: string
          message_id: string | null
          outcome: string
          owner_id: string
          reason: string | null
          recipient: string
          recipient_name: string
          wave_id: string | null
        }
        ComputedFields: never
        Insert: {
          basis?: string | null
          body: string
          channel: string
          conversation_id: string
          created_at?: string
          detail?: Json | null
          finished_at?: string | null
          id?: string
          kind: string
          message_id?: string | null
          outcome?: string
          owner_id: string
          reason?: string | null
          recipient: string
          recipient_name: string
          wave_id?: string | null
        }
        Update: {
          basis?: string | null
          body?: string
          channel?: string
          conversation_id?: string
          created_at?: string
          detail?: Json | null
          finished_at?: string | null
          id?: string
          kind?: string
          message_id?: string | null
          outcome?: string
          owner_id?: string
          reason?: string | null
          recipient?: string
          recipient_name?: string
          wave_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "assistant_sends_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "assistant_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      assistant_tool_calls: {
        Row: {
          arguments: NonNullable<Json>
          conversation_id: string
          created_at: string
          duration_ms: number
          error: string | null
          id: string
          message_id: string | null
          outcome: string
          owner_id: string
          permission: string
          result: Json | null
          tool: string
        }
        ComputedFields: never
        Insert: {
          arguments?: NonNullable<Json>
          conversation_id: string
          created_at?: string
          duration_ms: number
          error?: string | null
          id?: string
          message_id?: string | null
          outcome: string
          owner_id: string
          permission: string
          result?: Json | null
          tool: string
        }
        Update: {
          arguments?: NonNullable<Json>
          conversation_id?: string
          created_at?: string
          duration_ms?: number
          error?: string | null
          id?: string
          message_id?: string | null
          outcome?: string
          owner_id?: string
          permission?: string
          result?: Json | null
          tool?: string
        }
        Relationships: [
          {
            foreignKeyName: "assistant_tool_calls_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "assistant_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assistant_tool_calls_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "assistant_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      assistant_undo_claims: {
        Row: {
          action_id: string
          conversation_id: string
          created_at: string
          owner_id: string
        }
        ComputedFields: never
        Insert: {
          action_id: string
          conversation_id: string
          created_at?: string
          owner_id: string
        }
        Update: {
          action_id?: string
          conversation_id?: string
          created_at?: string
          owner_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "assistant_undo_claims_action_id_fkey"
            columns: ["action_id"]
            isOneToOne: true
            referencedRelation: "assistant_actions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assistant_undo_claims_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "assistant_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_submissions: {
        Row: {
          condition: string
          created_at: string
          crm_failure: string | null
          crm_synced: boolean | null
          customer_text_failure: string | null
          customer_text_sent: boolean | null
          delivery_recorded_at: string | null
          email: string
          email_failure: string | null
          email_sent: boolean | null
          followup_email_id: string | null
          gclid: string | null
          hear_about: string | null
          id: string
          kind: string
          marketing_consent: boolean | null
          name: string
          notes: string | null
          owner_sms_failure: string | null
          owner_sms_sent: boolean | null
          phone: string
          preferred_date: string
          preferred_time: string
          service: string
          slot_conflict: boolean | null
          source: string | null
          status: string
          status_updated_at: string | null
          status_updated_by: string | null
          transactional_consent: boolean | null
          vehicle: string
        }
        ComputedFields: never
        Insert: {
          condition: string
          created_at?: string
          crm_failure?: string | null
          crm_synced?: boolean | null
          customer_text_failure?: string | null
          customer_text_sent?: boolean | null
          delivery_recorded_at?: string | null
          email: string
          email_failure?: string | null
          email_sent?: boolean | null
          followup_email_id?: string | null
          gclid?: string | null
          hear_about?: string | null
          id?: string
          kind?: string
          marketing_consent?: boolean | null
          name: string
          notes?: string | null
          owner_sms_failure?: string | null
          owner_sms_sent?: boolean | null
          phone: string
          preferred_date: string
          preferred_time: string
          service: string
          slot_conflict?: boolean | null
          source?: string | null
          status?: string
          status_updated_at?: string | null
          status_updated_by?: string | null
          transactional_consent?: boolean | null
          vehicle: string
        }
        Update: {
          condition?: string
          created_at?: string
          crm_failure?: string | null
          crm_synced?: boolean | null
          customer_text_failure?: string | null
          customer_text_sent?: boolean | null
          delivery_recorded_at?: string | null
          email?: string
          email_failure?: string | null
          email_sent?: boolean | null
          followup_email_id?: string | null
          gclid?: string | null
          hear_about?: string | null
          id?: string
          kind?: string
          marketing_consent?: boolean | null
          name?: string
          notes?: string | null
          owner_sms_failure?: string | null
          owner_sms_sent?: boolean | null
          phone?: string
          preferred_date?: string
          preferred_time?: string
          service?: string
          slot_conflict?: boolean | null
          source?: string | null
          status?: string
          status_updated_at?: string | null
          status_updated_by?: string | null
          transactional_consent?: boolean | null
          vehicle?: string
        }
        Relationships: []
      }
      closed_dates: {
        Row: {
          closed_on: string
          created_at: string
          every_year: boolean
          id: string
          reason: string
        }
        ComputedFields: never
        Insert: {
          closed_on: string
          created_at?: string
          every_year?: boolean
          id?: string
          reason?: string
        }
        Update: {
          closed_on?: string
          created_at?: string
          every_year?: boolean
          id?: string
          reason?: string
        }
        Relationships: []
      }
      collection_settings: {
        Row: {
          account_card: string | null
          account_cash: string | null
          account_other: string | null
          account_transfer: string | null
          balance_prompt_status: string | null
          deposit_large_cents: number | null
          deposit_prompt_status: string | null
          deposit_small_cents: number | null
          deposit_threshold_cents: number | null
          full_amount_over_share: number | null
          id: boolean
          notices_expected_since: string | null
          review_url: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_card?: string | null
          account_cash?: string | null
          account_other?: string | null
          account_transfer?: string | null
          balance_prompt_status?: string | null
          deposit_large_cents?: number | null
          deposit_prompt_status?: string | null
          deposit_small_cents?: number | null
          deposit_threshold_cents?: number | null
          full_amount_over_share?: number | null
          id?: boolean
          notices_expected_since?: string | null
          review_url?: string | null
          updated_at?: string
        }
        Update: {
          account_card?: string | null
          account_cash?: string | null
          account_other?: string | null
          account_transfer?: string | null
          balance_prompt_status?: string | null
          deposit_large_cents?: number | null
          deposit_prompt_status?: string | null
          deposit_small_cents?: number | null
          deposit_threshold_cents?: number | null
          full_amount_over_share?: number | null
          id?: boolean
          notices_expected_since?: string | null
          review_url?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      customer_messages: {
        Row: {
          appointment_id: string | null
          body: string
          contact_id: string | null
          created_at: string
          dedupe_key: string
          failure: string | null
          id: string
          job_id: string | null
          kind: string
          recipient_name: string
          recipient_phone: string | null
          sent_at: string | null
          sent_by: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          appointment_id?: string | null
          body: string
          contact_id?: string | null
          created_at?: string
          dedupe_key: string
          failure?: string | null
          id?: string
          job_id?: string | null
          kind: string
          recipient_name: string
          recipient_phone?: string | null
          sent_at?: string | null
          sent_by?: string | null
          status?: string
        }
        Update: {
          appointment_id?: string | null
          body?: string
          contact_id?: string | null
          created_at?: string
          dedupe_key?: string
          failure?: string | null
          id?: string
          job_id?: string | null
          kind?: string
          recipient_name?: string
          recipient_phone?: string | null
          sent_at?: string | null
          sent_by?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_messages_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      job_money_events: {
        Row: {
          amount_cents: number
          created_at: string
          event_key: string
          failure: string | null
          id: string
          job_id: string | null
          method: string
          recorded_by: string | null
          reverses: string | null
          source: string
          taken_at: string
          wave_id: string | null
          wave_object_id: string | null
          write_state: string
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          created_at?: string
          event_key: string
          failure?: string | null
          id?: string
          job_id?: string | null
          method: string
          recorded_by?: string | null
          reverses?: string | null
          source: string
          taken_at: string
          wave_id?: string | null
          wave_object_id?: string | null
          write_state: string
        }
        Update: {
          amount_cents?: number
          created_at?: string
          event_key?: string
          failure?: string | null
          id?: string
          job_id?: string | null
          method?: string
          recorded_by?: string | null
          reverses?: string | null
          source?: string
          taken_at?: string
          wave_id?: string | null
          wave_object_id?: string | null
          write_state?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_money_events_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_money_events_reverses_fkey"
            columns: ["reverses"]
            isOneToOne: true
            referencedRelation: "job_money_events"
            referencedColumns: ["id"]
          },
        ]
      }
      job_photos: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          job_id: string
          kind: string
          path: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          job_id: string
          kind: string
          path: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          job_id?: string
          kind?: string
          path?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_photos_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      jobs: {
        Row: {
          created_at: string
          created_by: string | null
          crm_appointment_id: string | null
          crm_contact_id: string | null
          customer_email: string | null
          customer_name: string
          customer_phone: string | null
          done_at: string | null
          drying_at: string | null
          id: string
          in_bay_at: string | null
          joined_at: string | null
          joined_car: string | null
          joined_link: string | null
          origin: string
          ready_at: string | null
          scheduled_start: string | null
          service: string | null
          status: string
          vehicle: string | null
          wave_estimate_id: string | null
          wave_invoice_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          crm_appointment_id?: string | null
          crm_contact_id?: string | null
          customer_email?: string | null
          customer_name: string
          customer_phone?: string | null
          done_at?: string | null
          drying_at?: string | null
          id?: string
          in_bay_at?: string | null
          joined_at?: string | null
          joined_car?: string | null
          joined_link?: string | null
          origin: string
          ready_at?: string | null
          scheduled_start?: string | null
          service?: string | null
          status?: string
          vehicle?: string | null
          wave_estimate_id?: string | null
          wave_invoice_id?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          crm_appointment_id?: string | null
          crm_contact_id?: string | null
          customer_email?: string | null
          customer_name?: string
          customer_phone?: string | null
          done_at?: string | null
          drying_at?: string | null
          id?: string
          in_bay_at?: string | null
          joined_at?: string | null
          joined_car?: string | null
          joined_link?: string | null
          origin?: string
          ready_at?: string | null
          scheduled_start?: string | null
          service?: string | null
          status?: string
          vehicle?: string | null
          wave_estimate_id?: string | null
          wave_invoice_id?: string | null
        }
        Relationships: []
      }
      owner_allowlist: {
        Row: {
          email: string
          support: boolean
        }
        ComputedFields: never
        Insert: {
          email: string
          support?: boolean
        }
        Update: {
          email?: string
          support?: boolean
        }
        Relationships: []
      }
      owner_app_opens: {
        Row: {
          last_opened_at: string
          owner_id: string
          support: boolean
        }
        ComputedFields: never
        Insert: {
          last_opened_at?: string
          owner_id?: string
          support?: boolean
        }
        Update: {
          last_opened_at?: string
          owner_id?: string
          support?: boolean
        }
        Relationships: []
      }
      owner_item_opens: {
        Row: {
          first_opened_at: string
          item_key: string
          owner_id: string
          support: boolean
        }
        ComputedFields: never
        Insert: {
          first_opened_at?: string
          item_key: string
          owner_id?: string
          support?: boolean
        }
        Update: {
          first_opened_at?: string
          item_key?: string
          owner_id?: string
          support?: boolean
        }
        Relationships: []
      }
      owner_nudges: {
        Row: {
          about_name: string
          body: string
          created_at: string
          dedupe_key: string
          failure: string | null
          id: string
          item_key: string
          rule: string
          sent_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          about_name: string
          body: string
          created_at?: string
          dedupe_key: string
          failure?: string | null
          id?: string
          item_key: string
          rule: string
          sent_at?: string | null
          status?: string
        }
        Update: {
          about_name?: string
          body?: string
          created_at?: string
          dedupe_key?: string
          failure?: string | null
          id?: string
          item_key?: string
          rule?: string
          sent_at?: string | null
          status?: string
        }
        Relationships: []
      }
      owner_preferences: {
        Row: {
          owner_id: string
          welcome_seen_at: string | null
        }
        ComputedFields: never
        Insert: {
          owner_id?: string
          welcome_seen_at?: string | null
        }
        Update: {
          owner_id?: string
          welcome_seen_at?: string | null
        }
        Relationships: []
      }
      owner_sent_activity: {
        Row: {
          body: string
          id: string
          kind: string
          owner_id: string
          recipient_detail: string | null
          recipient_name: string
          sent_at: string
        }
        ComputedFields: never
        Insert: {
          body: string
          id?: string
          kind: string
          owner_id?: string
          recipient_detail?: string | null
          recipient_name: string
          sent_at?: string
        }
        Update: {
          body?: string
          id?: string
          kind?: string
          owner_id?: string
          recipient_detail?: string | null
          recipient_name?: string
          sent_at?: string
        }
        Relationships: []
      }
      owner_set_prices: {
        Row: {
          inquiry_id: string
          line_key: string
          line_name: string
          owner_id: string
          quantity: number
          service: string | null
          set_at: string
          size: string | null
          unit_cents: number
        }
        ComputedFields: never
        Insert: {
          inquiry_id: string
          line_key: string
          line_name: string
          owner_id?: string
          quantity?: number
          service?: string | null
          set_at?: string
          size?: string | null
          unit_cents: number
        }
        Update: {
          inquiry_id?: string
          line_key?: string
          line_name?: string
          owner_id?: string
          quantity?: number
          service?: string | null
          set_at?: string
          size?: string | null
          unit_cents?: number
        }
        Relationships: []
      }
      quote_audit_log: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          id: string
          payload_hash: string | null
          quote_ref: string | null
          response: Json | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          id?: string
          payload_hash?: string | null
          quote_ref?: string | null
          response?: Json | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          id?: string
          payload_hash?: string | null
          quote_ref?: string | null
          response?: Json | null
        }
        Relationships: []
      }
      quote_drafts: {
        Row: {
          inquiry_id: string
          lines: NonNullable<Json>
          owner_id: string
          size: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          inquiry_id: string
          lines?: NonNullable<Json>
          owner_id?: string
          size?: string | null
          updated_at?: string
        }
        Update: {
          inquiry_id?: string
          lines?: NonNullable<Json>
          owner_id?: string
          size?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      quote_send_tokens: {
        Row: {
          created_at: string
          expires_at: string
          id: string
          owner_id: string
          quote_hash: string
          used_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at: string
          id?: string
          owner_id: string
          quote_hash: string
          used_at?: string | null
        }
        Update: {
          created_at?: string
          expires_at?: string
          id?: string
          owner_id?: string
          quote_hash?: string
          used_at?: string | null
        }
        Relationships: []
      }
      quote_service_map: {
        Row: {
          label: string | null
          pricing_mode: string
          service: string
          size: string
          wave_product_id: string | null
        }
        ComputedFields: never
        Insert: {
          label?: string | null
          pricing_mode: string
          service: string
          size: string
          wave_product_id?: string | null
        }
        Update: {
          label?: string | null
          pricing_mode?: string
          service?: string
          size?: string
          wave_product_id?: string | null
        }
        Relationships: []
      }
      scheduled_runs: {
        Row: {
          finished_at: string | null
          gap_minutes: number | null
          id: string
          started_at: string
          summary: Json | null
        }
        ComputedFields: never
        Insert: {
          finished_at?: string | null
          gap_minutes?: number | null
          id?: string
          started_at?: string
          summary?: Json | null
        }
        Update: {
          finished_at?: string | null
          gap_minutes?: number | null
          id?: string
          started_at?: string
          summary?: Json | null
        }
        Relationships: []
      }
      send_refusals: {
        Row: {
          channel: string
          destination: string
          first_at: string
          id: string
          kind: string
          last_at: string
          reason: string
          ref: string
          times: number
        }
        ComputedFields: never
        Insert: {
          channel: string
          destination: string
          first_at?: string
          id?: string
          kind: string
          last_at?: string
          reason: string
          ref?: string
          times?: number
        }
        Update: {
          channel?: string
          destination?: string
          first_at?: string
          id?: string
          kind?: string
          last_at?: string
          reason?: string
          ref?: string
          times?: number
        }
        Relationships: []
      }
      service_holds: {
        Row: {
          changed_at: string
          match_words: string[]
          name: string
          on_hold: boolean
          reason: string
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          match_words: string[]
          name: string
          on_hold?: boolean
          reason: string
        }
        Update: {
          changed_at?: string
          match_words?: string[]
          name?: string
          on_hold?: boolean
          reason?: string
        }
        Relationships: []
      }
      stated_prices: {
        Row: {
          applies_to: string
          id: string
          label: string
          note: string
          size: string | null
          stated_on: string
          unit_cents: number
        }
        ComputedFields: never
        Insert: {
          applies_to: string
          id?: string
          label: string
          note?: string
          size?: string | null
          stated_on: string
          unit_cents: number
        }
        Update: {
          applies_to?: string
          id?: string
          label?: string
          note?: string
          size?: string | null
          stated_on?: string
          unit_cents?: number
        }
        Relationships: []
      }
      wave_health: {
        Row: {
          checked_at: string
          failing_since: string | null
          fails_in_a_row: number
          id: string
          last_message: string | null
          last_ms: number | null
          last_ok_at: string | null
          last_source: string | null
          last_stage: string | null
          last_status: number | null
        }
        ComputedFields: never
        Insert: {
          checked_at?: string
          failing_since?: string | null
          fails_in_a_row?: number
          id?: string
          last_message?: string | null
          last_ms?: number | null
          last_ok_at?: string | null
          last_source?: string | null
          last_stage?: string | null
          last_status?: number | null
        }
        Update: {
          checked_at?: string
          failing_since?: string | null
          fails_in_a_row?: number
          id?: string
          last_message?: string | null
          last_ms?: number | null
          last_ok_at?: string | null
          last_source?: string | null
          last_stage?: string | null
          last_status?: number | null
        }
        Relationships: []
      }
      wave_notice_refusals: {
        Row: {
          at: string
          id: string
          reason: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          id?: string
          reason: string
        }
        Update: {
          at?: string
          id?: string
          reason?: string
        }
        Relationships: []
      }
      wave_notices: {
        Row: {
          detail: string | null
          event_id: string
          event_type: string
          job_id: string | null
          outcome: string
          payload: NonNullable<Json>
          received_at: string
          wave_object_id: string | null
        }
        ComputedFields: never
        Insert: {
          detail?: string | null
          event_id: string
          event_type: string
          job_id?: string | null
          outcome: string
          payload: NonNullable<Json>
          received_at?: string
          wave_object_id?: string | null
        }
        Update: {
          detail?: string | null
          event_id?: string
          event_type?: string
          job_id?: string | null
          outcome?: string
          payload?: NonNullable<Json>
          received_at?: string
          wave_object_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "wave_notices_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      wave_writes: {
        Row: {
          attempt_at: string | null
          created_at: string
          created_by: string | null
          failure: string | null
          job_id: string | null
          key: string
          kind: string
          state: string
          updated_at: string
          wave_id: string | null
        }
        ComputedFields: never
        Insert: {
          attempt_at?: string | null
          created_at?: string
          created_by?: string | null
          failure?: string | null
          job_id?: string | null
          key: string
          kind: string
          state: string
          updated_at?: string
          wave_id?: string | null
        }
        Update: {
          attempt_at?: string | null
          created_at?: string
          created_by?: string | null
          failure?: string | null
          job_id?: string | null
          key?: string
          kind?: string
          state?: string
          updated_at?: string
          wave_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "wave_writes_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      assistant_finish_job: { Args: { p_job: string }; Returns: string }
      assistant_reopen_job: {
        Args: { p_job: string; p_status: string }
        Returns: undefined
      }
      is_owner: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_support_owner: { Args: Record<PropertyKey, never>; Returns: boolean }
      note_send_refusal: {
        Args: {
          p_channel: string
          p_destination: string
          p_kind: string
          p_reason: string
          p_ref: string
        }
        Returns: undefined
      }
      owner_app_started_at: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      scheduled_run_secret: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
    }
    Enums: {
      [_ in never]: never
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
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
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
