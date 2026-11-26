/**
 * tengeworks core: a forwarding client for the hosted
 * KzCalc MCP server, a set of Kazakhstan 2026
 * calculators over caller-supplied figures.
 *
 * No calculation happens on this machine. tools/list is
 * answered from the literal definitions below, which
 * reproduce a live capture of the upstream server word
 * for word (name, title, description and inputSchema
 * exactly as captured, including the `$schema` marker
 * each captured inputSchema carries). A tools/call
 * travels upstream over a streamable-HTTP JSON-RPC
 * session: an initialize POST, a
 * notifications/initialized POST, then the tools/call
 * POST, carrying the Mcp-Session-Id response header on
 * later requests when the upstream issues one. The
 * session opens lazily on the first forwarded call and
 * is reused for the client's lifetime.
 *
 * The surface is the full captured surface: all 11
 * tools. Two of them deserve a plain note.
 * `kz_otbasy_mortgage` estimates a two-stage housing
 * loan (deposit, down-payment and limit checks on
 * supplied figures) and `kz_asp_estimate` tests an
 * income criterion on the caller's own supplied family
 * figures; both are compute-only estimators — neither
 * takes an application, neither submits anything,
 * neither identifies a third party, and no lender or
 * agency receives anything.
 *
 * The endpoint is pinned to https://mcp.kzcalc.com/mcp
 * and may be replaced with the KZCALC_MCP_URL
 * environment variable (that override is a labelled
 * reconstruction). The registry record declares NO
 * headers on the remote: no auth header is ever sent,
 * under any environment.
 *
 * A successful upstream result is returned exactly as
 * received, isError flag and extra fields included.
 * Failures — an upstream JSON-RPC error, a non-2xx
 * status, a body that cannot be parsed, or a fetch that
 * throws or times out — become an isError result whose
 * text begins with `tengeworks error:` (that rendering
 * is a labelled reconstruction). Replies may be plain
 * JSON or SSE (`data:` lines); the JSON-RPC message
 * whose id matches the request wins.
 */
import type {
  FetchFn,
  FetchResponseLike,
  ForwardDeps,
  ToolArgs,
  ToolDef,
  ToolResult,
} from "./types.js";

export const VERSION = "0.1.0";

export const DEFAULT_ENDPOINT_URL = "https://mcp.kzcalc.com/mcp";

export const DEFAULT_TIMEOUT_MS = 30000;

export const PROTOCOL_VERSION = "2025-03-26";

/* ------------------------------------------------------------------ */
/* Tool definitions (tools/list literals, verbatim from the live       */
/* capture in harness/fixtures/kzcalc-tools-original.json; generated   */
/* programmatically by parsing and re-serialising the fixture JSON,    */
/* never retyped)                                                      */
/* ------------------------------------------------------------------ */

// TOOL_DEFS_GENERATED_START
export const TOOL_DEFS: ToolDef[] = [
  {
    "name": "kz_indicators_2026",
    "title": "Kazakhstan 2026 statutory indicators",
    "description": "Kazakhstan indicators / показатели РК / Қазақстан көрсеткіштері. Returns the 2026 Kazakhstan statutory indicators used by KzCalc with their official sources: MRP (monthly calculation index), MZP (minimum wage), BDO (base official salary), subsistence minimum, and the payroll rates and caps (OPV, VOSMS, IPN, base tax deduction, OPVR, SO, OOSMS, social tax). Use it instead of model memory: these figures change every year.",
    "inputSchema": {
      "$schema": "http://json-schema.org/draft-07/schema#",
      "type": "object",
      "properties": {
        "lang": {
          "default": "ru",
          "description": "Language of source titles, limitation notes and page links: \"ru\" (Russian) or \"kk\" (Kazakh). Default \"ru\".",
          "type": "string",
          "enum": [
            "ru",
            "kk"
          ]
        }
      }
    }
  },
  {
    "name": "kz_salary_gross_to_net",
    "title": "Kazakhstan salary: gross to net (2026)",
    "description": "Net salary / зарплата на руки после налогов / қолға тиетін жалақы. Converts a monthly gross salary (\"до вычета налогов\") into the net amount paid to the employee in Kazakhstan under 2026 rules, with the employee withholdings (OPV, VOSMS, IPN) and the employer contributions (OPVR, SO, OOSMS, social tax) line by line.",
    "inputSchema": {
      "$schema": "http://json-schema.org/draft-07/schema#",
      "type": "object",
      "properties": {
        "gross_salary_kzt": {
          "type": "number",
          "exclusiveMinimum": 0,
          "maximum": 100000000,
          "description": "Gross monthly salary, in tenge (KZT) per month."
        },
        "employee_type": {
          "default": "standard",
          "description": "\"standard\" (default) or \"pensioner\" (reached pension age and receives a pension: no OPV, VOSMS, OPVR, SO, OOSMS).",
          "type": "string",
          "enum": [
            "standard",
            "pensioner"
          ]
        },
        "apply_base_deduction": {
          "default": true,
          "description": "Apply the base tax deduction of 30 MRP per month. Set false when it is already applied at another tax agent (Tax Code art. 437).",
          "type": "boolean"
        },
        "born_before_1975": {
          "default": false,
          "description": "Born before 1 January 1975: the employer pays no OPVR (Social Code art. 248 p. 6). Ignored for pensioners.",
          "type": "boolean"
        },
        "lang": {
          "default": "ru",
          "description": "Language of source titles, limitation notes and page links: \"ru\" (Russian) or \"kk\" (Kazakh). Default \"ru\".",
          "type": "string",
          "enum": [
            "ru",
            "kk"
          ]
        }
      },
      "required": [
        "gross_salary_kzt"
      ]
    }
  },
  {
    "name": "kz_salary_net_to_gross",
    "title": "Kazakhstan salary: net to gross (2026)",
    "description": "Gross salary / зарплата до вычетов / есептелген жалақы. Finds the monthly gross salary needed so that the employee receives a target net amount (\"на руки\") in Kazakhstan under 2026 rules. Returns the smallest whole-tenge gross whose rounded net equals the target, with the full withholding and contribution breakdown.",
    "inputSchema": {
      "$schema": "http://json-schema.org/draft-07/schema#",
      "type": "object",
      "properties": {
        "net_salary_kzt": {
          "type": "number",
          "exclusiveMinimum": 0,
          "maximum": 100000000,
          "description": "Desired net (take-home) monthly salary, in tenge (KZT) per month."
        },
        "employee_type": {
          "default": "standard",
          "description": "\"standard\" (default) or \"pensioner\" (reached pension age and receives a pension: no OPV, VOSMS, OPVR, SO, OOSMS).",
          "type": "string",
          "enum": [
            "standard",
            "pensioner"
          ]
        },
        "apply_base_deduction": {
          "default": true,
          "description": "Apply the base tax deduction of 30 MRP per month. Set false when it is already applied at another tax agent (Tax Code art. 437).",
          "type": "boolean"
        },
        "born_before_1975": {
          "default": false,
          "description": "Born before 1 January 1975: the employer pays no OPVR (Social Code art. 248 p. 6). Ignored for pensioners.",
          "type": "boolean"
        },
        "lang": {
          "default": "ru",
          "description": "Language of source titles, limitation notes and page links: \"ru\" (Russian) or \"kk\" (Kazakh). Default \"ru\".",
          "type": "string",
          "enum": [
            "ru",
            "kk"
          ]
        }
      },
      "required": [
        "net_salary_kzt"
      ]
    }
  },
  {
    "name": "kz_mrp_convert",
    "title": "Convert MRP to tenge and back (2026)",
    "description": "MRP to tenge / МРП в тенге / АЕК теңгеге. Converts between MRP (monthly calculation index, АЕК/МРП) and tenge using the 2026 MRP value. Use it for fines, fees, benefits and tax thresholds that the law states in MRP.",
    "inputSchema": {
      "$schema": "http://json-schema.org/draft-07/schema#",
      "type": "object",
      "properties": {
        "amount": {
          "type": "number",
          "minimum": 0,
          "maximum": 1000000000000,
          "description": "Amount to convert, in the unit given by \"unit\"."
        },
        "unit": {
          "type": "string",
          "enum": [
            "mrp",
            "kzt"
          ],
          "description": "\"mrp\": amount is a number of MRP, result is tenge. \"kzt\": amount is tenge, result is MRP."
        },
        "lang": {
          "default": "ru",
          "description": "Language of source titles, limitation notes and page links: \"ru\" (Russian) or \"kk\" (Kazakh). Default \"ru\".",
          "type": "string",
          "enum": [
            "ru",
            "kk"
          ]
        }
      },
      "required": [
        "amount",
        "unit"
      ]
    }
  },
  {
    "name": "kz_ip910_taxes",
    "title": "Kazakhstan sole proprietor on the simplified declaration (form 910), 2026",
    "description": "Sole proprietor taxes / налоги ИП упрощенка / ЖК салықтары. Calculates, for an individual entrepreneur (ИП) without employees on the simplified declaration (form 910.00), the half-year tax and the mandatory monthly payments for themselves in 2026: OPV, OPVR, SO and VOSMS, with the exemptions for pensioners, people born before 1975 and people with disabilities. Ask the user for the declared monthly income: it is required and sets the contribution base.",
    "inputSchema": {
      "$schema": "http://json-schema.org/draft-07/schema#",
      "type": "object",
      "properties": {
        "semiannual_income_kzt": {
          "type": "number",
          "exclusiveMinimum": 0,
          "maximum": 10000000000000,
          "description": "Income for the half-year, in tenge (KZT)."
        },
        "monthly_declared_income_kzt": {
          "type": "number",
          "exclusiveMinimum": 0,
          "maximum": 10000000000,
          "description": "Monthly income the entrepreneur declares for contributions, in tenge. The base is limited to 1–50 MZP (1–7 MZP for SO)."
        },
        "tax_rate": {
          "default": 0.04,
          "description": "Tax rate on income as a fraction: 0.02, 0.03, 0.04 (default), 0.05 or 0.06, as set by the local maslikhat.",
          "type": "number",
          "enum": [
            0.02,
            0.03,
            0.04,
            0.05,
            0.06
          ]
        },
        "is_pensioner": {
          "default": false,
          "description": "Pensioner: exempt from OPV, OPVR, SO and VOSMS.",
          "type": "boolean"
        },
        "born_before_1975": {
          "default": false,
          "description": "Born before 1 January 1975: no OPVR.",
          "type": "boolean"
        },
        "has_disability": {
          "default": false,
          "description": "Any disability: VOSMS is paid by the state.",
          "type": "boolean"
        },
        "has_permanent_group_1_2_disability": {
          "default": false,
          "description": "Group I or II disability established permanently: also exempt from OPV and OPVR.",
          "type": "boolean"
        },
        "lang": {
          "default": "ru",
          "description": "Language of source titles, limitation notes and page links: \"ru\" (Russian) or \"kk\" (Kazakh). Default \"ru\".",
          "type": "string",
          "enum": [
            "ru",
            "kk"
          ]
        }
      },
      "required": [
        "semiannual_income_kzt",
        "monthly_declared_income_kzt"
      ]
    }
  },
  {
    "name": "kz_traffic_fine_discount",
    "title": "Kazakhstan traffic fine: 50% discount deadline (2026)",
    "description": "Traffic fine discount / скидка на штраф ПДД / айыппұл жеңілдігі. Calculates the deadline and amounts for paying a Kazakhstan administrative (traffic) fine with the 50% discount (КоАП РК art. 811): the strict calendar deadline (delivery date + 7 days), an informational deadline moved to a working day, full and discounted amounts, and remaining days. Delivery date must be in 2026. Give either violation_id from the catalog or custom_mrp_multiple (fine size in MRP), not both. Catalog: speed_10_20: Превышение скорости на 10–20 км/ч (ст. 592 ч. 1 КоАП РК (5 МРП)); speed_20_40: Превышение скорости на 20–40 км/ч (ст. 592 ч. 2 КоАП РК (10 МРП)); speed_40_60: Превышение скорости на 40–60 км/ч (ст. 592 ч. 3 КоАП РК (20 МРП)); speed_60_plus: Превышение скорости на 60 и более км/ч (ст. 592 ч. 3-1 КоАП РК (40 МРП)); speed_repeat: Повторное превышение скорости на 20–60 км/ч в течение года (ст. 592 ч. 4 КоАП РК, повтор ч. 2 или 3 (30 МРП)); speed_60_plus_repeat: Повторное превышение скорости на 60 и более км/ч в течение года (ст. 592 ч. 5 КоАП РК, повтор ч. 3-1 (60 МРП)); red_light: Проезд на запрещающий сигнал светофора (ст. 599 ч. 1 КоАП РК (10 МРП)); red_light_repeat: Повторный проезд на запрещающий сигнал светофора (ст. 599 ч. 2 КоАП РК (15 МРП)); markings_signs: Несоблюдение разметки, знаков, Bus Lane, стоп-линии (ст. 601 ч. 1 КоАП РК (3 МРП)); markings_signs_repeat: Повторное нарушение требований разметки или знаков (ст. 601 ч. 2 КоАП РК (10 МРП)); seatbelt: Непристегнутый ремень безопасности (ст. 593 ч. 2 КоАП РК (5 МРП)); phone: Пользование телефоном при управлении ТС (ст. 591 ч. 1 КоАП РК (5 МРП)); parking: Нарушение правил остановки или стоянки (ст. 597 ч. 1 КоАП РК (5 МРП)); parking_sidewalk: Стоянка на тротуаре, клумбах, детских площадках (ст. 597 ч. 2 КоАП РК (10 МРП)).",
    "inputSchema": {
      "$schema": "http://json-schema.org/draft-07/schema#",
      "type": "object",
      "properties": {
        "delivery_date": {
          "type": "string",
          "pattern": "^\\d{4}-\\d{2}-\\d{2}$",
          "description": "Date the decision was delivered, YYYY-MM-DD, in 2026."
        },
        "violation_id": {
          "description": "Violation from the catalog (see tool description).",
          "type": "string",
          "enum": [
            "speed_10_20",
            "speed_20_40",
            "speed_40_60",
            "speed_60_plus",
            "speed_repeat",
            "speed_60_plus_repeat",
            "red_light",
            "red_light_repeat",
            "markings_signs",
            "markings_signs_repeat",
            "seatbelt",
            "phone",
            "parking",
            "parking_sidewalk"
          ]
        },
        "custom_mrp_multiple": {
          "description": "Fine size in MRP for a violation that is not in the catalog.",
          "type": "number",
          "exclusiveMinimum": 0,
          "maximum": 100000
        },
        "current_date": {
          "description": "Date to count remaining days from, YYYY-MM-DD. Default: today in Kazakhstan (Asia/Almaty).",
          "type": "string",
          "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
        },
        "lang": {
          "default": "ru",
          "description": "Language of source titles, limitation notes and page links: \"ru\" (Russian) or \"kk\" (Kazakh). Default \"ru\".",
          "type": "string",
          "enum": [
            "ru",
            "kk"
          ]
        }
      },
      "required": [
        "delivery_date"
      ]
    }
  },
  {
    "name": "kz_teacher_salary",
    "title": "Kazakhstan teacher salary (2026)",
    "description": "Teacher pay / зарплата учителя / мұғалім жалақысы. Calculates the monthly salary of a Kazakhstan state-school teacher in 2026 under Government Decree No. 1193 and the Law \"On the Status of the Pedagogue\": position salary by education and experience, qualification category, class supervision, notebook checking, rural and master-degree supplements, then gross, withholdings (OPV, VOSMS, IPN) and net. Experience, category, curator and notebook options are fixed ids; ask the user which applies and do not guess. experience_id: exp_0 = До 1 года; exp_1_2 = От 1 года до 2 лет; exp_2_3 = От 2 до 3 лет; exp_3_5 = От 3 до 5 лет; exp_5_7 = От 5 до 7 лет; exp_7_10 = От 7 до 10 лет; exp_10_13 = От 10 до 13 лет; exp_13_16 = От 13 до 16 лет; exp_16_20 = От 16 до 20 лет; exp_20_plus = Более 20 лет. category_id: none = Без категории / Педагог; moderator = Педагог-модератор (+30%); expert = Педагог-эксперт (+35%); researcher = Педагог-исследователь (+40%); master = Педагог-мастер (+50%). curator_id: none = Не является классным руководителем; primary = 1–4 классы (50% БДО); secondary = 5–11 классы (60% БДО). notebook_check_id: none = Без проверки тетрадей; primary = 1–4 классы: общее (40% БДО, фиксированная); primary_national_lang = 1–4 классы: казахский/нац. язык в классах с русским яз. (50% БДО); secondary_sciences = 5–11 классы: математика, физика, химия, биология, иностранный язык, черчение (40% БДО); languages_secondary = 5–11 классы: казахский, русский, родные языки и литература (50% БДО).",
    "inputSchema": {
      "$schema": "http://json-schema.org/draft-07/schema#",
      "type": "object",
      "properties": {
        "education_level": {
          "type": "string",
          "enum": [
            "higher",
            "secondary"
          ],
          "description": "\"higher\" (university degree) or \"secondary\" (secondary specialized education)."
        },
        "experience_id": {
          "type": "string",
          "enum": [
            "exp_0",
            "exp_1_2",
            "exp_2_3",
            "exp_3_5",
            "exp_5_7",
            "exp_7_10",
            "exp_10_13",
            "exp_13_16",
            "exp_16_20",
            "exp_20_plus"
          ],
          "description": "Work experience bracket id (see tool description)."
        },
        "category_id": {
          "type": "string",
          "enum": [
            "none",
            "moderator",
            "expert",
            "researcher",
            "master"
          ],
          "description": "Qualification category id (see tool description)."
        },
        "weekly_hours": {
          "type": "number",
          "minimum": 1,
          "maximum": 36,
          "description": "Actual weekly teaching load in hours, 1 to 36."
        },
        "standard_hours": {
          "default": 16,
          "description": "Standard weekly load that equals one full rate: 16 (general secondary education, default) or 18 (colleges and vocational education; Law \"On the Status of the Pedagogue\" art. 8 p. 3).",
          "type": "number",
          "enum": [
            16,
            18
          ]
        },
        "curator_id": {
          "default": "none",
          "description": "Class supervision supplement id (see tool description). Default \"none\".",
          "type": "string",
          "enum": [
            "none",
            "primary",
            "secondary"
          ]
        },
        "notebook_check_id": {
          "default": "none",
          "description": "Notebook and written work checking supplement id (see tool description). Default \"none\".",
          "type": "string",
          "enum": [
            "none",
            "primary",
            "primary_national_lang",
            "secondary_sciences",
            "languages_secondary"
          ]
        },
        "is_rural": {
          "default": false,
          "description": "Works in a rural area: the calculator applies a 25% supplement (the law sets a minimum of 25%) on pay for hours and the category supplement.",
          "type": "boolean"
        },
        "has_master_degree": {
          "default": false,
          "description": "Has a master degree of a scientific-pedagogical direction: supplement of 10 MRP (Law \"On the Status of the Pedagogue\" art. 8 p. 5).",
          "type": "boolean"
        },
        "is_cabinet_manager": {
          "default": false,
          "description": "Heads a study room, workshop or laboratory: supplement at the calculator's model rate (not confirmed against a primary source, see assumptions).",
          "type": "boolean"
        },
        "is_small_class": {
          "default": false,
          "description": "Class has fewer than 15 pupils: supervision and notebook supplements are paid at 50%.",
          "type": "boolean"
        },
        "apply_tax_deduction": {
          "default": true,
          "description": "Apply the base tax deduction of 30 MRP per month. Set false when it is already applied at another tax agent.",
          "type": "boolean"
        },
        "lang": {
          "default": "ru",
          "description": "Language of source titles, limitation notes and page links: \"ru\" (Russian) or \"kk\" (Kazakh). Default \"ru\".",
          "type": "string",
          "enum": [
            "ru",
            "kk"
          ]
        }
      },
      "required": [
        "education_level",
        "experience_id",
        "category_id",
        "weekly_hours"
      ]
    }
  },
  {
    "name": "kz_maternity_benefits",
    "title": "Kazakhstan maternity and childcare benefits (2026)",
    "description": "Maternity benefits / декретные пособия / декрет төлемдері. Estimates the Kazakhstan state benefits around a birth in 2026: the one-off birth payment, the maternity leave payment (126 days, or 140 days for a complicated or multiple birth), and the monthly childcare allowance until the child is 1.5 years old. For an employed mother it needs two incomes: the average monthly insured income for the last 12 months (leave) and for the last 24 months (childcare). For a mother who is not employed, only the fixed amounts by child rank apply and incomes are ignored.",
    "inputSchema": {
      "$schema": "http://json-schema.org/draft-07/schema#",
      "type": "object",
      "properties": {
        "is_employed": {
          "type": "boolean",
          "description": "True if the mother has insured employment income; false for a mother who is not employed."
        },
        "child_rank": {
          "type": "integer",
          "minimum": 1,
          "maximum": 100,
          "description": "Birth order of this child: 1, 2, 3, or 4 for the fourth and any later child."
        },
        "leave_type": {
          "default": "standard",
          "description": "\"standard\" (126 days, single birth) or \"complicated\" (140 days: complicated or multiple birth).",
          "type": "string",
          "enum": [
            "standard",
            "complicated"
          ]
        },
        "average_monthly_income_12m_kzt": {
          "description": "Average monthly insured income for the last 12 months (maternity leave base), in tenge (KZT) per month. Required when is_employed is true.",
          "type": "number",
          "minimum": 0,
          "maximum": 10000000000
        },
        "average_monthly_income_24m_kzt": {
          "description": "Average monthly insured income for the last 24 months (childcare allowance base), in tenge (KZT) per month. Required when is_employed is true.",
          "type": "number",
          "minimum": 0,
          "maximum": 10000000000
        },
        "lang": {
          "default": "ru",
          "description": "Language of source titles, limitation notes and page links: \"ru\" (Russian) or \"kk\" (Kazakh). Default \"ru\".",
          "type": "string",
          "enum": [
            "ru",
            "kk"
          ]
        }
      },
      "required": [
        "is_employed",
        "child_rank"
      ]
    }
  },
  {
    "name": "kz_asp_estimate",
    "title": "Kazakhstan targeted social assistance (АСП) income test and estimate, 2026",
    "description": "Targeted assistance estimate / расчет АСП / АӘК есебі. Tests the income criterion for targeted social assistance (АСП) in Kazakhstan and estimates the monthly and quarterly amount: the difference between the family poverty line and family income, plus 1.5 MRP for each child aged 1 to 6, from the application month to the end of that quarter. It does not decide eligibility: the family survey, employment measures, social contract and refusal grounds are decided by the authority. The poverty line is regional and changes every quarter, so the user must supply it: do not guess it. Since 2025 it is the larger of 35% of the median income and 70% of the regional subsistence minimum for the quarter before the application quarter (MTSZN order No. 160).",
    "inputSchema": {
      "$schema": "http://json-schema.org/draft-07/schema#",
      "type": "object",
      "properties": {
        "family_members": {
          "type": "integer",
          "minimum": 1,
          "maximum": 100,
          "description": "Number of family members."
        },
        "children_age_1_to_6": {
          "default": 0,
          "description": "Children aged 1 to 6 inclusive. Cannot exceed family_members.",
          "type": "integer",
          "minimum": 0,
          "maximum": 100
        },
        "monthly_total_income_kzt": {
          "type": "number",
          "minimum": 0,
          "maximum": 10000000000,
          "description": "Total monthly family income, in tenge (KZT)."
        },
        "poverty_line_kzt": {
          "type": "number",
          "exclusiveMinimum": 0,
          "maximum": 10000000,
          "description": "Poverty line for the applicant's region and quarter, in tenge per person per month. Must come from the user or an official source."
        },
        "application_month": {
          "type": "integer",
          "minimum": 1,
          "maximum": 12,
          "description": "Month of application, 1 to 12. It fixes how many months of the quarter remain."
        },
        "lang": {
          "default": "ru",
          "description": "Language of source titles, limitation notes and page links: \"ru\" (Russian) or \"kk\" (Kazakh). Default \"ru\".",
          "type": "string",
          "enum": [
            "ru",
            "kk"
          ]
        }
      },
      "required": [
        "family_members",
        "monthly_total_income_kzt",
        "poverty_line_kzt",
        "application_month"
      ]
    }
  },
  {
    "name": "kz_enpf_threshold",
    "title": "ENPF pension savings: amount available above the sufficiency threshold (2026)",
    "description": "Pension savings threshold / порог ЕНПФ / БЖЗҚ жеткіліктілік шегі. Compares a person's mandatory pension savings (OPV) in ENPF with the 2026 minimum sufficiency threshold for their age (the table covers ages 20–62) and returns the amount above it that may be used for housing or treatment, or the shortfall. Ages below the table give no available amount; ages above it are treated as retirement age. The actual right to withdraw and the balance are confirmed by ENPF and the operators when applying.",
    "inputSchema": {
      "$schema": "http://json-schema.org/draft-07/schema#",
      "type": "object",
      "properties": {
        "age": {
          "type": "integer",
          "minimum": 18,
          "maximum": 80,
          "description": "Age in full years, 18 to 80."
        },
        "opv_savings_kzt": {
          "type": "number",
          "minimum": 0,
          "maximum": 500000000,
          "description": "Mandatory pension contribution (OPV) savings in ENPF, in tenge (KZT). Rounded down to whole tenge."
        },
        "lang": {
          "default": "ru",
          "description": "Language of source titles, limitation notes and page links: \"ru\" (Russian) or \"kk\" (Kazakh). Default \"ru\".",
          "type": "string",
          "enum": [
            "ru",
            "kk"
          ]
        }
      },
      "required": [
        "age",
        "opv_savings_kzt"
      ]
    }
  },
  {
    "name": "kz_otbasy_mortgage",
    "title": "Otbasy Bank \"Nauryz\" / \"Otau\" two-stage housing loan (2026)",
    "description": "Otbasy mortgage estimate / ипотека Отбасы банк / Отбасы банк ипотекасы. Estimates the two-stage housing loan of Otbasy Bank under the \"Nauryz\" and \"Otau\" programs: the checks on deposit, down payment and loan limit, the monthly payment of stage 1 (preliminary loan, 8 years: interest plus savings), and the stage 2 payment range (housing loan, 11 years, 3.5%–5.0%). It is a formula estimate, not the bank's schedule: the stage 2 rate depends on the bank's accumulated score, the 20% state premium and the deposit term. Loan limits depend on the region: 36 million KZT for Astana and Almaty, 30 million KZT for other regions.",
    "inputSchema": {
      "$schema": "http://json-schema.org/draft-07/schema#",
      "type": "object",
      "properties": {
        "program": {
          "type": "string",
          "enum": [
            "nauryz",
            "otau"
          ],
          "description": "\"nauryz\" or \"otau\"."
        },
        "property_value_kzt": {
          "type": "integer",
          "minimum": 1000000,
          "maximum": 1000000000,
          "description": "Price of the home, in whole tenge (KZT)."
        },
        "down_payment_kzt": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991,
          "description": "Own down payment and savings (housing savings deposit and ENPF funds included), in whole tenge. Must be below the property value."
        },
        "region": {
          "type": "string",
          "enum": [
            "major",
            "other"
          ],
          "description": "\"major\": Astana or Almaty (loan limit 36 million KZT). \"other\": any other region (30 million KZT)."
        },
        "property_type": {
          "type": "string",
          "enum": [
            "primary_raw",
            "primary_finished",
            "secondary"
          ],
          "description": "\"primary_raw\": new build with rough finish or share construction (down payment 20%). \"primary_finished\": new build with finish (10% under \"Nauryz\"; 20% under \"Otau\"). \"secondary\": resale home, allowed only in certain locations."
        },
        "is_susn": {
          "default": false,
          "description": "Socially vulnerable category (СУСН): stage 1 rate 7% instead of 9%.",
          "type": "boolean"
        },
        "lang": {
          "default": "ru",
          "description": "Language of source titles, limitation notes and page links: \"ru\" (Russian) or \"kk\" (Kazakh). Default \"ru\".",
          "type": "string",
          "enum": [
            "ru",
            "kk"
          ]
        }
      },
      "required": [
        "program",
        "property_value_kzt",
        "down_payment_kzt",
        "region",
        "property_type"
      ]
    }
  }
];
// TOOL_DEFS_GENERATED_END

export const TOOL_NAMES = TOOL_DEFS.map((t) => t.name);

/** Whether `name` belongs to the captured surface. */
export function isKnownTool(name: string): boolean {
  return TOOL_NAMES.includes(name);
}

/* ------------------------------------------------------------------ */
/* Forwarding client                                                   */
/* ------------------------------------------------------------------ */

function errorResult(detail: string): ToolResult {
  return {
    content: [{ type: "text", text: `tengeworks error: ${detail}` }],
    isError: true,
  };
}

function rpcErrorMessage(error: unknown): string {
  if (error !== null && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message !== "") return message;
    return JSON.stringify(error);
  }
  return String(error);
}

/**
 * Read a JSON-RPC response body, tolerating SSE framing.
 * Returns the message whose id matches `expectedId` when
 * present, otherwise the last parseable message, otherwise
 * null when nothing in the body parses.
 */
export function parseRpcBody(
  text: string,
  expectedId?: number,
): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const candidates: Record<string, unknown>[] = [];
  const tryPush = (payload: string): void => {
    try {
      const parsed: unknown = JSON.parse(payload);
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        candidates.push(parsed as Record<string, unknown>);
      }
    } catch {
      // Not a JSON payload; skip this candidate.
    }
  };
  if (trimmed.includes("data:")) {
    for (const line of trimmed.split("\n")) {
      const t = line.trim();
      if (!t.startsWith("data:")) continue;
      const payload = t.slice("data:".length).trim();
      if (payload !== "" && payload !== "[DONE]") tryPush(payload);
    }
  } else {
    tryPush(trimmed);
  }
  if (candidates.length === 0) return null;
  if (expectedId !== undefined) {
    const match = candidates.find((c) => c.id === expectedId);
    if (match !== undefined) return match;
  }
  return candidates[candidates.length - 1];
}

async function defaultFetch(
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
): Promise<FetchResponseLike> {
  return fetch(url, init) as unknown as FetchResponseLike;
}

/**
 * A forwarding client holding a single upstream session,
 * opened lazily on first use and reused from then on
 * (for the process lifetime in the MCP server, or for a
 * single invocation in the CLI).
 */
export class TengeworksClient {
  private readonly deps: ForwardDeps;
  private sessionId: string | null = null;
  private ready = false;
  private sessionPromise: Promise<void> | null = null;
  private idCounter = 0;

  constructor(deps: ForwardDeps = {}) {
    this.deps = deps;
  }

  private fetchFn(): FetchFn {
    return this.deps.fetchFn ?? defaultFetch;
  }

  private endpointUrl(): string {
    if (this.deps.url && this.deps.url.trim() !== "") return this.deps.url.trim();
    const raw = (this.deps.env ?? process.env).KZCALC_MCP_URL;
    if (raw && raw.trim() !== "") return raw.trim();
    return DEFAULT_ENDPOINT_URL;
  }

  private timeoutMs(): number {
    if (typeof this.deps.timeoutMs === "number" && this.deps.timeoutMs > 0) {
      return this.deps.timeoutMs;
    }
    return DEFAULT_TIMEOUT_MS;
  }

  private nextId(): number {
    this.idCounter += 1;
    return this.idCounter;
  }

  private async post(
    body: unknown,
    withSession: boolean,
  ): Promise<FetchResponseLike> {
    // The registry record declares NO headers on the remote:
    // no Authorization (or any other auth) header is ever sent.
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (withSession && this.sessionId !== null) {
      headers["Mcp-Session-Id"] = this.sessionId;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs());
    try {
      return await this.fetchFn()(this.endpointUrl(), {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private async ensureSession(): Promise<void> {
    if (this.ready) return;
    if (this.sessionPromise === null) {
      this.sessionPromise = (async () => {
        const initId = this.nextId();
        const initRes = await this.post(
          {
            jsonrpc: "2.0",
            id: initId,
            method: "initialize",
            params: {
              protocolVersion: PROTOCOL_VERSION,
              capabilities: {},
              clientInfo: { name: "tengeworks", version: VERSION },
            },
          },
          false,
        );
        const sessionId = initRes.headers.get("mcp-session-id");
        if (sessionId) this.sessionId = sessionId;
        const initText = await initRes.text();
        const initParsed = parseRpcBody(initText, initId);
        if (initParsed !== null && initParsed.error) {
          throw new Error(rpcErrorMessage(initParsed.error));
        }
        if (initRes.status < 200 || initRes.status >= 300) {
          throw new Error(`HTTP ${initRes.status}`);
        }
        if (initParsed === null && initText.trim() !== "") {
          throw new Error("malformed response");
        }
        const initializedRes = await this.post(
          { jsonrpc: "2.0", method: "notifications/initialized" },
          true,
        );
        try {
          await initializedRes.text();
        } catch {
          // Nothing needed from the notification response body.
        }
        this.ready = true;
      })();
    }
    try {
      await this.sessionPromise;
    } catch (err) {
      this.sessionPromise = null;
      this.sessionId = null;
      throw err;
    }
  }

  /** Forward one tool call; upstream failures come back as isError results. */
  async callTool(name: string, args: ToolArgs): Promise<ToolResult> {
    try {
      await this.ensureSession();
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : String(err));
    }

    const callId = this.nextId();
    let callRes: FetchResponseLike;
    try {
      callRes = await this.post(
        {
          jsonrpc: "2.0",
          id: callId,
          method: "tools/call",
          params: { name, arguments: args ?? {} },
        },
        true,
      );
    } catch (err) {
      return errorResult(
        `request failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const parsed = parseRpcBody(await callRes.text(), callId);
    if (parsed !== null && parsed.error) {
      return errorResult(rpcErrorMessage(parsed.error));
    }
    if (callRes.status < 200 || callRes.status >= 300) {
      return errorResult(`HTTP ${callRes.status}`);
    }
    if (parsed === null) return errorResult("malformed response");
    const result = parsed.result as ToolResult | undefined;
    if (result === undefined || result === null || typeof result !== "object") {
      return errorResult("malformed response");
    }
    // Hand the upstream result back exactly as received.
    return result;
  }
}

/** Build a forwarding client; tests inject a fake fetch and env through deps. */
export function createClient(deps: ForwardDeps = {}): TengeworksClient {
  return new TengeworksClient(deps);
}

/** One-shot helper: a fresh client for a single call (the CLI path). */
export async function callTool(
  name: string,
  args: ToolArgs,
  deps: ForwardDeps = {},
): Promise<ToolResult> {
  return new TengeworksClient(deps).callTool(name, args);
}
