// Hand-written in the format of `supabase gen types typescript`, to match
// supabase/migrations. tests/db/types.test.ts fails when it drifts from the
// schema. Regenerate with `npm run db:types` once the Supabase CLI is set up.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Tables: {
      commitment_state: {
        Row: {
          owner_id: string;
          revision: number;
          updated_at: string;
        };
        Insert: {
          owner_id: string;
          revision?: number;
          updated_at?: string;
        };
        Update: {
          owner_id?: string;
          revision?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      cycle_commitments: {
        Row: {
          allocation_minutes: number;
          cycle_id: string;
          id: string;
          original_outcomes: string[];
          original_title: string;
          owner_id: string;
          role: string;
          routine_minutes: number;
          subquest_id: string;
        };
        Insert: {
          allocation_minutes: number;
          cycle_id: string;
          id?: string;
          original_outcomes: string[];
          original_title: string;
          owner_id?: string;
          role: string;
          routine_minutes?: number;
          subquest_id: string;
        };
        Update: {
          allocation_minutes?: number;
          cycle_id?: string;
          id?: string;
          original_outcomes?: string[];
          original_title?: string;
          owner_id?: string;
          role?: string;
          routine_minutes?: number;
          subquest_id?: string;
        };
        Relationships: [];
      };
      cycle_revisions: {
        Row: {
          created_at: string;
          cycle_id: string;
          id: string;
          kind: string;
          owner_id: string;
          plan: Json;
          reason: string;
          revision_no: number;
        };
        Insert: {
          created_at?: string;
          cycle_id: string;
          id?: string;
          kind: string;
          owner_id?: string;
          plan: Json;
          reason: string;
          revision_no: number;
        };
        Update: {
          created_at?: string;
          cycle_id?: string;
          id?: string;
          kind?: string;
          owner_id?: string;
          plan?: Json;
          reason?: string;
          revision_no?: number;
        };
        Relationships: [];
      };
      cycles: {
        Row: {
          available_minutes: number;
          cadence: string;
          created_at: string;
          id: string;
          over_capacity_acknowledged: boolean;
          owner_id: string;
          review_date: string;
          start_date: string;
          status: string;
          timezone: string;
        };
        Insert: {
          available_minutes: number;
          cadence: string;
          created_at?: string;
          id?: string;
          over_capacity_acknowledged?: boolean;
          owner_id?: string;
          review_date: string;
          start_date: string;
          status?: string;
          timezone: string;
        };
        Update: {
          available_minutes?: number;
          cadence?: string;
          created_at?: string;
          id?: string;
          over_capacity_acknowledged?: boolean;
          owner_id?: string;
          review_date?: string;
          start_date?: string;
          status?: string;
          timezone?: string;
        };
        Relationships: [];
      };
      decision_events: {
        Row: {
          created_at: string;
          id: string;
          other_subquest_id: string | null;
          owner_id: string;
          promoted_subquest_id: string | null;
          reason: string | null;
          role: string | null;
          subquest_id: string;
          type: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          other_subquest_id?: string | null;
          owner_id: string;
          promoted_subquest_id?: string | null;
          reason?: string | null;
          role?: string | null;
          subquest_id: string;
          type: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          other_subquest_id?: string | null;
          owner_id?: string;
          promoted_subquest_id?: string | null;
          reason?: string | null;
          role?: string | null;
          subquest_id?: string;
          type?: string;
        };
        Relationships: [];
      };
      evidence_links: {
        Row: {
          created_at: string;
          id: string;
          label: string;
          owner_id: string;
          skill_id: string | null;
          stage_id: string | null;
          updated_at: string;
          url: string | null;
        };
        Insert: {
          created_at?: string;
          id?: string;
          label: string;
          owner_id?: string;
          skill_id?: string | null;
          stage_id?: string | null;
          updated_at?: string;
          url?: string | null;
        };
        Update: {
          created_at?: string;
          id?: string;
          label?: string;
          owner_id?: string;
          skill_id?: string | null;
          stage_id?: string | null;
          updated_at?: string;
          url?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "evidence_links_skill_fkey";
            columns: ["skill_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "skills";
            referencedColumns: ["id", "owner_id"];
          },
          {
            foreignKeyName: "evidence_links_stage_fkey";
            columns: ["stage_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "quest_stages";
            referencedColumns: ["id", "owner_id"];
          },
        ];
      };
      journal_entries: {
        Row: {
          actual_minutes: number | null;
          body: string;
          client_request_id: string;
          contribution: string | null;
          created_at: string;
          cycle_id: string | null;
          entry_type: string;
          id: string;
          lesson: string | null;
          milestone_id: string | null;
          occurred_at: string;
          origin: string;
          owner_id: string;
          practice_kind: string | null;
          quest_id: string;
          result: string | null;
          resume_note: string | null;
          routine_id: string | null;
          stage_id: string | null;
          subquest_id: string | null;
          work_status: string | null;
          work_url: string | null;
        };
        Insert: {
          actual_minutes?: number | null;
          body: string;
          client_request_id: string;
          contribution?: string | null;
          created_at?: string;
          cycle_id?: string | null;
          entry_type: string;
          id?: string;
          lesson?: string | null;
          milestone_id?: string | null;
          occurred_at: string;
          origin?: string;
          owner_id?: string;
          practice_kind?: string | null;
          quest_id: string;
          result?: string | null;
          resume_note?: string | null;
          routine_id?: string | null;
          stage_id?: string | null;
          subquest_id?: string | null;
          work_status?: string | null;
          work_url?: string | null;
        };
        Update: {
          actual_minutes?: number | null;
          body?: string;
          client_request_id?: string;
          contribution?: string | null;
          created_at?: string;
          cycle_id?: string | null;
          entry_type?: string;
          id?: string;
          lesson?: string | null;
          milestone_id?: string | null;
          occurred_at?: string;
          origin?: string;
          owner_id?: string;
          practice_kind?: string | null;
          quest_id?: string;
          result?: string | null;
          resume_note?: string | null;
          routine_id?: string | null;
          stage_id?: string | null;
          subquest_id?: string | null;
          work_status?: string | null;
          work_url?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "journal_entries_milestone_fkey";
            columns: ["milestone_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "milestones";
            referencedColumns: ["id", "owner_id"];
          },
          {
            foreignKeyName: "journal_entries_routine_cycle_fkey";
            columns: ["routine_id", "cycle_id"];
            isOneToOne: false;
            referencedRelation: "routines";
            referencedColumns: ["id", "cycle_id"];
          },
          {
            foreignKeyName: "journal_entries_routine_fkey";
            columns: ["routine_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "routines";
            referencedColumns: ["id", "owner_id"];
          },
          {
            foreignKeyName: "journal_entries_quest_fkey";
            columns: ["quest_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "quests";
            referencedColumns: ["id", "owner_id"];
          },
          {
            foreignKeyName: "journal_entries_stage_fkey";
            columns: ["stage_id", "quest_id"];
            isOneToOne: false;
            referencedRelation: "quest_stages";
            referencedColumns: ["id", "quest_id"];
          },
          {
            foreignKeyName: "journal_entries_subquest_fkey";
            columns: ["subquest_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "subquests";
            referencedColumns: ["id", "owner_id"];
          },
        ];
      };
      milestones: {
        Row: {
          completed_at: string | null;
          created_at: string;
          evidence: string | null;
          id: string;
          notes: string | null;
          outcome: string;
          owner_id: string;
          position: number;
          revision: number;
          subquest_id: string;
          title: string;
          updated_at: string;
        };
        Insert: {
          completed_at?: string | null;
          created_at?: string;
          evidence?: string | null;
          id?: string;
          notes?: string | null;
          outcome: string;
          owner_id?: string;
          position: number;
          revision?: number;
          subquest_id: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          completed_at?: string | null;
          created_at?: string;
          evidence?: string | null;
          id?: string;
          notes?: string | null;
          outcome?: string;
          owner_id?: string;
          position?: number;
          revision?: number;
          subquest_id?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "milestones_subquest_fkey";
            columns: ["subquest_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "subquests";
            referencedColumns: ["id", "owner_id"];
          },
        ];
      };
      quest_stages: {
        Row: {
          archived_at: string | null;
          assessed_available: boolean;
          capabilities: string | null;
          completed_at: string | null;
          created_at: string;
          id: string;
          owner_id: string;
          pilot_suggestion: string | null;
          position: number;
          purpose: string | null;
          quest_id: string;
          remaining_questions: string[] | null;
          revision: number;
          title: string;
          updated_at: string;
        };
        Insert: {
          archived_at?: string | null;
          assessed_available?: boolean;
          capabilities?: string | null;
          completed_at?: string | null;
          created_at?: string;
          id?: string;
          owner_id?: string;
          pilot_suggestion?: string | null;
          position: number;
          purpose?: string | null;
          quest_id: string;
          remaining_questions?: string[] | null;
          revision?: number;
          title: string;
          updated_at?: string;
        };
        Update: {
          archived_at?: string | null;
          assessed_available?: boolean;
          capabilities?: string | null;
          completed_at?: string | null;
          created_at?: string;
          id?: string;
          owner_id?: string;
          pilot_suggestion?: string | null;
          position?: number;
          purpose?: string | null;
          quest_id?: string;
          remaining_questions?: string[] | null;
          revision?: number;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "quest_stages_quest_fkey";
            columns: ["quest_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "quests";
            referencedColumns: ["id", "owner_id"];
          },
        ];
      };
      quests: {
        Row: {
          audience: string | null;
          created_at: string;
          current_stage_id: string | null;
          deadline: string | null;
          id: string;
          owner_id: string;
          purpose: string | null;
          revision: number;
          status: string;
          title: string;
          updated_at: string;
        };
        Insert: {
          audience?: string | null;
          created_at?: string;
          current_stage_id?: string | null;
          deadline?: string | null;
          id?: string;
          owner_id?: string;
          purpose?: string | null;
          revision?: number;
          status?: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          audience?: string | null;
          created_at?: string;
          current_stage_id?: string | null;
          deadline?: string | null;
          id?: string;
          owner_id?: string;
          purpose?: string | null;
          revision?: number;
          status?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "quests_current_stage_fkey";
            columns: ["current_stage_id", "id"];
            isOneToOne: false;
            referencedRelation: "quest_stages";
            referencedColumns: ["id", "quest_id"];
          },
        ];
      };
      routine_revisions: {
        Row: {
          created_at: string;
          id: string;
          kind: string;
          owner_id: string;
          plan: Json;
          revision_no: number;
          routine_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          kind: string;
          owner_id?: string;
          plan: Json;
          revision_no: number;
          routine_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          kind?: string;
          owner_id?: string;
          plan?: Json;
          revision_no?: number;
          routine_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "routine_revisions_routine_fkey";
            columns: ["routine_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "routines";
            referencedColumns: ["id", "owner_id"];
          },
        ];
      };
      routines: {
        Row: {
          commitment_id: string;
          created_at: string;
          cue: string;
          cycle_id: string;
          id: string;
          minimum_version: string;
          name: string;
          owner_id: string;
          revision: number;
          session_minutes: number;
          start_time: string | null;
          status: string;
          timezone: string | null;
          updated_at: string;
          weekdays: number[];
          weekly_minutes: number;
        };
        Insert: {
          commitment_id: string;
          created_at?: string;
          cue: string;
          cycle_id: string;
          id?: string;
          minimum_version: string;
          name: string;
          owner_id?: string;
          revision?: number;
          session_minutes: number;
          start_time?: string | null;
          status?: string;
          timezone?: string | null;
          updated_at?: string;
          weekdays: number[];
          weekly_minutes?: number;
        };
        Update: {
          commitment_id?: string;
          created_at?: string;
          cue?: string;
          cycle_id?: string;
          id?: string;
          minimum_version?: string;
          name?: string;
          owner_id?: string;
          revision?: number;
          session_minutes?: number;
          start_time?: string | null;
          status?: string;
          timezone?: string | null;
          updated_at?: string;
          weekdays?: number[];
          weekly_minutes?: number;
        };
        Relationships: [
          {
            foreignKeyName: "routines_commitment_cycle_fkey";
            columns: ["commitment_id", "cycle_id"];
            isOneToOne: false;
            referencedRelation: "cycle_commitments";
            referencedColumns: ["id", "cycle_id"];
          },
          {
            foreignKeyName: "routines_commitment_owner_fkey";
            columns: ["commitment_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "cycle_commitments";
            referencedColumns: ["id", "owner_id"];
          },
        ];
      };
      skills: {
        Row: {
          created_at: string;
          id: string;
          name: string;
          owner_id: string;
          revision: number;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          name: string;
          owner_id?: string;
          revision?: number;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          name?: string;
          owner_id?: string;
          revision?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      stage_criteria: {
        Row: {
          assessed_at: string | null;
          assessment: string;
          created_at: string;
          description: string;
          id: string;
          owner_id: string;
          position: number;
          revision: number;
          stage_id: string;
          updated_at: string;
        };
        Insert: {
          assessed_at?: string | null;
          assessment?: string;
          created_at?: string;
          description: string;
          id?: string;
          owner_id?: string;
          position: number;
          revision?: number;
          stage_id: string;
          updated_at?: string;
        };
        Update: {
          assessed_at?: string | null;
          assessment?: string;
          created_at?: string;
          description?: string;
          id?: string;
          owner_id?: string;
          position?: number;
          revision?: number;
          stage_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "stage_criteria_stage_fkey";
            columns: ["stage_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "quest_stages";
            referencedColumns: ["id", "owner_id"];
          },
        ];
      };
      stage_skills: {
        Row: {
          created_at: string;
          id: string;
          owner_id: string;
          skill_id: string;
          stage_id: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          owner_id?: string;
          skill_id: string;
          stage_id: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          owner_id?: string;
          skill_id?: string;
          stage_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "stage_skills_skill_fkey";
            columns: ["skill_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "skills";
            referencedColumns: ["id", "owner_id"];
          },
          {
            foreignKeyName: "stage_skills_stage_fkey";
            columns: ["stage_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "quest_stages";
            referencedColumns: ["id", "owner_id"];
          },
        ];
      };
      subquest_dependencies: {
        Row: {
          created_at: string;
          depends_on_id: string;
          id: string;
          owner_id: string;
          subquest_id: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          depends_on_id: string;
          id?: string;
          owner_id?: string;
          subquest_id: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          depends_on_id?: string;
          id?: string;
          owner_id?: string;
          subquest_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "subquest_dependencies_depends_on_fkey";
            columns: ["depends_on_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "subquests";
            referencedColumns: ["id", "owner_id"];
          },
          {
            foreignKeyName: "subquest_dependencies_subquest_fkey";
            columns: ["subquest_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "subquests";
            referencedColumns: ["id", "owner_id"];
          },
        ];
      };
      subquest_decisions: {
        Row: {
          created_at: string;
          explanation: string;
          id: string;
          owner_id: string;
          pending_milestone_ids: string[];
          subquest_id: string;
        };
        Insert: {
          created_at?: string;
          explanation: string;
          id?: string;
          owner_id?: string;
          pending_milestone_ids: string[];
          subquest_id: string;
        };
        Update: {
          created_at?: string;
          explanation?: string;
          id?: string;
          owner_id?: string;
          pending_milestone_ids?: string[];
          subquest_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "subquest_decisions_subquest_fkey";
            columns: ["subquest_id", "owner_id"];
            isOneToOne: true;
            referencedRelation: "subquests";
            referencedColumns: ["id", "owner_id"];
          },
        ];
      };
      subquests: {
        Row: {
          active_role: string | null;
          completed_at: string | null;
          completion_evidence: string | null;
          completion_notes: string | null;
          created_at: string;
          deadline: string | null;
          effort: string | null;
          id: string;
          importance: string | null;
          outcome: string;
          owner_id: string;
          quest_id: string;
          revision: number;
          stage_id: string;
          status: string;
          title: string;
          updated_at: string;
        };
        Insert: {
          active_role?: string | null;
          completed_at?: string | null;
          completion_evidence?: string | null;
          completion_notes?: string | null;
          created_at?: string;
          deadline?: string | null;
          effort?: string | null;
          id?: string;
          importance?: string | null;
          outcome: string;
          owner_id?: string;
          quest_id: string;
          revision?: number;
          stage_id: string;
          status?: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          active_role?: string | null;
          completed_at?: string | null;
          completion_evidence?: string | null;
          completion_notes?: string | null;
          created_at?: string;
          deadline?: string | null;
          effort?: string | null;
          id?: string;
          importance?: string | null;
          outcome?: string;
          owner_id?: string;
          quest_id?: string;
          revision?: number;
          stage_id?: string;
          status?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "subquests_quest_fkey";
            columns: ["quest_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "quests";
            referencedColumns: ["id", "owner_id"];
          },
          {
            foreignKeyName: "subquests_stage_fkey";
            columns: ["stage_id", "quest_id"];
            isOneToOne: false;
            referencedRelation: "quest_stages";
            referencedColumns: ["id", "quest_id"];
          },
        ];
      };
    };
    Views: {
      quest_stage_display: {
        Row: {
          assessed_available: boolean | null;
          completed_at: string | null;
          created_at: string | null;
          display_status: string | null;
          id: string | null;
          owner_id: string | null;
          pilot_suggestion: string | null;
          position: number | null;
          purpose: string | null;
          quest_id: string | null;
          revision: number | null;
          title: string | null;
          updated_at: string | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      add_milestone: {
        Args: { p_outcome: string; p_subquest_id: string; p_title: string };
        Returns: Database["public"]["Tables"]["milestones"]["Row"];
      };
      complete_milestone: {
        Args: { p_evidence: string | null; p_milestone_id: string; p_notes: string | null };
        Returns: Database["public"]["Tables"]["milestones"]["Row"];
      };
      complete_subquest: {
        Args: {
          p_acknowledged_ids: string[] | null;
          p_confirm_incomplete: boolean | null;
          p_evidence: string | null;
          p_explanation: string | null;
          p_notes: string | null;
          p_subquest_id: string;
        };
        Returns: Database["public"]["Tables"]["subquests"]["Row"];
      };
      create_journal_entry: {
        Args: {
          p_body: string;
          p_client_request_id: string;
          p_contribution?: string | null;
          p_entry_type: string;
          p_lesson?: string | null;
          p_milestone_id?: string | null;
          p_occurred_at: string;
          p_quest_id: string;
          p_result?: string | null;
          p_resume_note?: string | null;
          p_stage_id?: string | null;
          p_subquest_id?: string | null;
          p_work_status?: string | null;
          p_work_url?: string | null;
        };
        Returns: Json;
      };
      create_subquest: {
        Args: {
          p_deadline: string | null;
          p_effort: string | null;
          p_importance: string | null;
          p_milestones: Json;
          p_outcome: string;
          p_stage_id: string;
          p_title: string;
        };
        Returns: string;
      };
      compute_review_date: {
        Args: { p_cadence: string; p_start: string };
        Returns: string;
      };
      cycle_json: {
        Args: { p_cycle_id: string };
        Returns: Json;
      };
      cycle_outcomes_ok: {
        Args: { p_outcomes: string[] };
        Returns: boolean;
      };
      cycle_plan: {
        Args: { p_cycle_id: string };
        Returns: Json;
      };
      cycle_whole_minutes: {
        Args: { p_value: Json };
        Returns: number;
      };
      create_routine: {
        Args: {
          p_commitment_id: string;
          p_cue: string;
          p_minimum_version: string;
          p_name: string;
          p_session_minutes: number;
          p_start_time?: string | null;
          p_timezone?: string | null;
          p_weekdays: number[];
        };
        Returns: Json;
      };
      list_routines: {
        Args: { p_cycle_id?: string | null };
        Returns: Json;
      };
      record_practice: {
        Args: {
          p_actual_minutes?: number | null;
          p_client_request_id: string;
          p_kind: string;
          p_notes?: string | null;
          p_occurred_at: string;
          p_routine_id: string;
        };
        Returns: Json;
      };
      set_routine_status: {
        Args: { p_expected_revision: number; p_routine_id: string; p_status: string };
        Returns: Json;
      };
      update_routine: {
        Args: {
          p_cue: string;
          p_expected_revision: number;
          p_minimum_version: string;
          p_name: string;
          p_routine_id: string;
          p_session_minutes: number;
          p_start_time?: string | null;
          p_timezone?: string | null;
          p_weekdays: number[];
        };
        Returns: Json;
      };
      get_current_cycle: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      start_cycle: {
        Args: {
          p_acknowledge: boolean;
          p_available_minutes: number;
          p_cadence: string;
          p_commitments: Json;
          p_expected_current_cycle_id: string | null;
          p_replace_reason?: string | null;
          p_start_date: string;
          p_timezone: string;
        };
        Returns: Json;
      };
      today_in: {
        Args: { p_timezone: string };
        Returns: string;
      };
      get_commitments: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      activate_subquest: {
        Args: { p_revision: number; p_role: string; p_subquest_id: string };
        Returns: Json;
      };
      release_subquest: {
        Args: {
          p_reason?: string | null;
          p_revision: number;
          p_subquest_id: string;
          p_to: string;
        };
        Returns: Json;
      };
      replace_subquest: {
        Args: {
          p_incoming_id: string;
          p_outgoing_id: string;
          p_reason?: string | null;
          p_revision: number;
          p_role: string;
        };
        Returns: Json;
      };
      referenced_stage_ids: {
        Args: { p_quest_id: string };
        Returns: string[];
      };
      save_quest: {
        Args: { p_quest_id: string | null; p_payload: Json };
        Returns: string;
      };
      stage_is_referenced: {
        Args: { p_stage_id: string };
        Returns: boolean;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};
