export interface SampleDocSpec {
  title: string;
  filename: string;
  sourceType: 'file' | 'text' | 'audio';
  docCategory: 'agreement' | 'legislation' | 'judgment' | 'case_record' | 'media_transcript';
  documentDate: string;
  jurisdiction: string;
  tags: string[];
  pages: Array<{
    pageNumber: number;
    rawText: string;
    extractionMethod: 'native' | 'gemini_vision' | 'transcript';
    timestampStart?: string;
    timestampEnd?: string;
    bbox?: { x: number; y: number; w: number; h: number };
  }>;
}

export const SAMPLE_CASE_META = {
  title: 'Mehta Infra Pvt. Ltd. v. Deccan Solar Works LLP',
  matterNumber: 'ARB/MUM/2025/0418',
  jurisdiction: 'India (Maharashtra)',
  court: 'Sole Arbitrator Tribunal, Mumbai (Seat: Mumbai)',
  description:
    'Fictional commercial arbitration involving a 12 MW solar module supply agreement, delayed commissioning notices, a contested scanned addendum with an unclear unit price, and contradictory site inspection and call records.',
};

export const SAMPLE_CASE_DOCUMENTS: SampleDocSpec[] = [
  {
    title: 'Master Solar Supply Agreement (2024)',
    filename: 'Master_Supply_Agreement_2024.pdf',
    sourceType: 'file',
    docCategory: 'agreement',
    documentDate: '2024-02-14',
    jurisdiction: 'India',
    tags: ['Contract', 'Liquidated Damages', 'Executed'],
    pages: [
      {
        pageNumber: 1,
        extractionMethod: 'native',
        bbox: { x: 8, y: 18, w: 84, h: 24 },
        rawText: `MASTER SUPPLY AND COMMISSIONING AGREEMENT
Dated: 14 February 2024
Between:
1. Mehta Infra Pvt. Ltd., CIN U45200MH2016PTC099112, Mumbai ("Buyer")
2. Deccan Solar Works LLP, LLPIN AAZ-4810, Pune ("Supplier")

Clause 2.1 — Contract Scope and Firm Price
The Supplier shall deliver and commission 12 MW of Tier-1 monocrystalline solar modules at the Buyer's Satara Industrial Park site for a total firm consideration of INR 42,60,00,000 (Rupees Forty-Two Crore Sixty Lakh only), exclusive of GST at 12%.

Clause 2.2 — Optional Monitoring Service
At the Buyer's written option, the Supplier may provide remote SCADA telemetry monitoring for INR 18,00,000 per annum. This service is optional and does not form part of the firm consideration unless separately accepted in writing.`,
      },
      {
        pageNumber: 2,
        extractionMethod: 'native',
        bbox: { x: 8, y: 26, w: 84, h: 30 },
        rawText: `Clause 5.1 — Delivery Milestones and Liquidated Damages
Delivery of all 12 MW modules shall be completed on or before 31 August 2024 ("Scheduled Completion Date").

Provided that if delay occurs solely due to Force Majeure events under Clause 9 or delayed civil handover by the Buyer, the Scheduled Completion Date shall stand extended day-for-day upon written notice issued within seven (7) days of the event.

Clause 5.2 — Liquidated Damages Cap
For unexcused delay beyond the Scheduled Completion Date, liquidated damages shall accrue at 0.5% of the delayed lot value per completed week, capped at 5% of the total Contract Price (maximum INR 2,13,00,000).

Clause 11.4 — Arbitration and Governing Law
All disputes arising out of or in connection with this Agreement shall be governed by Indian law and referred to a sole arbitrator under the Arbitration and Conciliation Act, 1996. The seat and venue of arbitration shall be Mumbai, Maharashtra.`,
      },
    ],
  },
  {
    title: 'Scanned Addendum No. 1 (Noisy Scan — Review Needed)',
    filename: 'Scanned_Addendum_No1_ocr.pdf',
    sourceType: 'file',
    docCategory: 'agreement',
    documentDate: '2024-07-09',
    jurisdiction: 'India',
    tags: ['Scanned OCR', 'Contested', 'Unsigned'],
    pages: [
      {
        pageNumber: 1,
        extractionMethod: 'gemini_vision',
        bbox: { x: 10, y: 34, w: 80, h: 28 },
        rawText: `SCANNED BY CAMSCANNER
CONFIDENTIAL
DRAFT
DRAFT
DRAFT
###~~~***///
ADDENDUM NO. 1 TO MASTER SUPPLY AGREEMENT
Date: 09 July 2024

The Parties propose to revise the Scheduled Completion Date from 31 August 2024 to 15 October 2024 due to port clearance delays affecting imported cells.

Revised Unit Price for Batch B modules: INR [??? illegible smear] per watt peak.
Total adjusted contract ceiling: Rs. [blank] (to be reconciled after customs invoice).

Note: Buyer's director signature block — [signature pending] / unsigned.
Supplier representative stamp appears faint; illegible date beneath stamp.
Signature illegible`,
      },
    ],
  },
  {
    title: 'Notice of Delay & Force Majeure Claim (Supplier Letter)',
    filename: 'Supplier_Notice_FM_2024-09-12.txt',
    sourceType: 'text',
    docCategory: 'case_record',
    documentDate: '2024-09-12',
    jurisdiction: 'India',
    tags: ['Force Majeure', 'Correspondence', 'Disputed'],
    pages: [
      {
        pageNumber: 1,
        extractionMethod: 'native',
        bbox: { x: 8, y: 20, w: 84, h: 26 },
        rawText: `Ref: DSW/SATARA/2024/118
Date: 12 September 2024
To: Project Director, Mehta Infra Pvt. Ltd., Mumbai

Subject: Formal Notice of Extension and Force Majeure Claim

We allege that severe customs congestion at Nhava Sheva Port between 20 June 2024 and 28 July 2024, coupled with incomplete foundation grading on Bay 3 and Bay 4 at Satara, delayed installation of 4.5 MW of Batch B modules.

Accordingly, we seek waiver of all liquidated damages under Clause 5.2 and confirm our revised target completion date of 15 October 2024, which we treat as agreed under Addendum No. 1.`,
      },
    ],
  },
  {
    title: 'Independent Site Inspection Report (Contradictory Evidence)',
    filename: 'Satara_Site_Inspection_Report.pdf',
    sourceType: 'file',
    docCategory: 'case_record',
    documentDate: '2024-08-29',
    jurisdiction: 'India',
    tags: ['Evidence', 'Contradiction', 'Site Report'],
    pages: [
      {
        pageNumber: 1,
        extractionMethod: 'native',
        bbox: { x: 8, y: 22, w: 84, h: 30 },
        rawText: `INDEPENDENT LENDER'S ENGINEER — SITE INSPECTION NOTE
Inspection Date: 29 August 2024
Site: Satara Industrial Park (12 MW Solar Project)

1. Civil Handover Finding: Foundation grading on Bays 1, 2, 3, and 4 was completed and certified ready for mounting structures on 10 July 2024, as signed by the Buyer's civil contractor and acknowledged in the site register.

2. Delivery Status Finding: Only 7.5 MW of solar modules were physically received at site as of 29 August 2024. Approximately 4.5 MW (Batch B) had not arrived. No written Force Majeure notice from Deccan Solar Works LLP was recorded in the site log during June or July 2024.

3. Note: The Supplier submitted Addendum No. 1 unsigned; Buyer's project manager explicitly wrote "Not approved pending price verification" in the weekly review minutes dated 16 July 2024.`,
      },
    ],
  },
  {
    title: 'Procurement Review Call Transcript (Timestamped Audio)',
    filename: 'Review_Call_16July2024.mp3',
    sourceType: 'audio',
    docCategory: 'media_transcript',
    documentDate: '2024-07-16',
    jurisdiction: 'India',
    tags: ['Audio Transcript', 'Negotiation', 'Timestamps'],
    pages: [
      {
        pageNumber: 1,
        extractionMethod: 'transcript',
        timestampStart: '02:14',
        timestampEnd: '04:08',
        rawText: `[02:14 - 02:51] Buyer Counsel: "We received your draft Addendum No. 1 dated 9 July, but the Batch B unit rate is blurred and our board has not approved the extension to 15 October. Please send a clean signed cost sheet."

[02:52 - 03:28] Supplier Lead: "Our port agent gave verbal clearance estimates; we will send customs invoices next week. We still expect handover by 15 October as a working target."

[03:29 - 04:08] Buyer Counsel: "To be clear, a working target is not a waiver of Clause 5.1 notice rules or Clause 5.2 liquidated damages. Nothing is amended unless both parties sign in writing."`,
      },
    ],
  },
  {
    title: 'Buyer Notice Invoking Arbitration (Sec. 21, 1996 Act)',
    filename: 'Section_21_Arbitration_Notice.txt',
    sourceType: 'text',
    docCategory: 'legislation',
    documentDate: '2024-11-05',
    jurisdiction: 'India',
    tags: ['Arbitration Act 1996', 'Section 21', 'Pleading'],
    pages: [
      {
        pageNumber: 1,
        extractionMethod: 'native',
        bbox: { x: 8, y: 18, w: 84, h: 28 },
        rawText: `NOTICE INVOKING ARBITRATION UNDER SECTION 21 OF THE ARBITRATION AND CONCILIATION ACT, 1996
Date: 05 November 2024

Mehta Infra Pvt. Ltd. ("Claimant") invokes Clause 11.4 of the Master Supply Agreement dated 14 February 2024.

Claimant alleges:
1. Supplier failed to deliver 4.5 MW Batch B modules by 31 August 2024 and missed even the unapproved 15 October 2024 target, completing delivery only on 28 October 2024.
2. Supplier failed to issue written Force Majeure notice within the mandatory seven (7) days stipulated in the proviso to Clause 5.1; its letter dated 12 September 2024 was issued 46 days after the claimed congestion ended.
3. Claimant demands liquidated damages calculated at 0.5% per completed week on the delayed lot value, reserving final quantum verification.`,
      },
    ],
  },
];
