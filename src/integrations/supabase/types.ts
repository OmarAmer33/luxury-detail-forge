export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      booking_submissions: {
        Row: {
          condition: string
          created_at: string
          crm_failure: string | null
          crm_synced: boolean | null
          delivery_recorded_at: string | null
          email: string
          email_failure: string | null
          email_sent: boolean | null
          followup_email_id: string | null
          gclid: string | null
          hear_about: string | null
          id: string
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
        Insert: {
          condition: string
          created_at?: string
          crm_failure?: string | null
          crm_synced?: boolean | null
          delivery_recorded_at?: string | null
          email: string
          email_failure?: string | null
          email_sent?: boolean | null
          followup_email_id?: string | null
          gclid?: string | null
          hear_about?: string | null
          id?: string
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
          delivery_recorded_at?: string | null
          email?: string
          email_failure?: string | null
          email_sent?: boolean | null
          followup_email_id?: string | null
          gclid?: string | null
          hear_about?: string | null
          id?: string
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
      customer_messages: {
        Row: {
          appointment_id: string | null
          body: string
          contact_id: string | null
          created_at: string
          dedupe_key: string
          failure: string | null
          id: string
          kind: string
          recipient_name: string
          recipient_phone: string | null
          sent_at: string | null
          sent_by: string | null
          status: string
        }
        Insert: {
          appointment_id?: string | null
          body: string
          contact_id?: string | null
          created_at?: string
          dedupe_key: string
          failure?: string | null
          id?: string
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
          kind?: string
          recipient_name?: string
          recipient_phone?: string | null
          sent_at?: string | null
          sent_by?: string | null
          status?: string
        }
        Relationships: []
      }
      owner_allowlist: {
        Row: {
          email: string
          support: boolean
        }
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
          lines: Json
          owner_id: string
          size: string | null
          updated_at: string
        }
        Insert: {
          inquiry_id: string
          lines?: Json
          owner_id?: string
          size?: string | null
          updated_at?: string
        }
        Update: {
          inquiry_id?: string
          lines?: Json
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
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      is_owner: { Args: never; Returns: boolean }
      is_support_owner: { Args: never; Returns: boolean }
      owner_app_started_at: { Args: never; Returns: string }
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

