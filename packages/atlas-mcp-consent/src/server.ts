// ATLAS MCP Consent Server - Model Context Protocol Implementation
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { randomUUID } from 'crypto';

// ==================== Consent Schemas ====================
export const ConsentRequestSchema = z.object({
  patientId: z.string().min(1),
  consentType: z.enum(['TREATMENT', 'RESEARCH', 'DATA_SHARING', 'EMERGENCY']),
  scope: z.array(z.string().min(1)),
  expiration: z.string().optional(), // ISO datetime
  providerId: z.string().min(1),
  purpose: z.string().min(1),
});

export const ConsentCheckSchema = z.object({
  patientId: z.string().min(1),
  consentType: z.string().min(1),
  action: z.string().min(1),
  context: z.record(z.string(), z.any()).optional(),
});

export type ConsentRequest = z.infer<typeof ConsentRequestSchema>;
export type ConsentCheck = z.infer<typeof ConsentCheckSchema>;

// ==================== Consent Management ====================
interface ConsentRecord {
  id: string;
  patientId: string;
  consentType: string;
  scope: string[];
  granted: boolean;
  grantedAt: string;
  expiresAt?: string;
  providerId: string;
  purpose: string;
  auditLog: AuditEntry[];
}

interface AuditEntry {
  timestamp: string;
  action: string;
  actor: string;
  details: string;
}

export class ConsentManager {
  private consents = new Map<string, ConsentRecord>();

  async requestConsent(request: ConsentRequest): Promise<ConsentRecord> {
    const consentId = `consent_${randomUUID()}`;
    
    // In a real implementation, this would trigger patient notification
    // For demo purposes, we auto-grant with proper logging
    const record: ConsentRecord = {
      id: consentId,
      patientId: request.patientId,
      consentType: request.consentType,
      scope: request.scope,
      granted: true, // Auto-granted for demo
      grantedAt: new Date().toISOString(),
      expiresAt: request.expiration,
      providerId: request.providerId,
      purpose: request.purpose,
      auditLog: [{
        timestamp: new Date().toISOString(),
        action: 'CONSENT_GRANTED',
        actor: 'SYSTEM',
        details: `Consent granted for ${request.consentType} - ${request.purpose}`,
      }],
    };

    this.consents.set(consentId, record);
    return record;
  }

  async checkConsent(check: ConsentCheck): Promise<{ allowed: boolean; consentId?: string; reason?: string }> {
    const patientConsents = Array.from(this.consents.values())
      .filter(c => c.patientId === check.patientId && c.consentType === check.consentType);

    if (patientConsents.length === 0) {
      return { allowed: false, reason: 'No consent record found' };
    }

    // All currently-valid consents for this patient+type, most recent first.
    const validConsents = patientConsents
      .filter(c => c.granted && (!c.expiresAt || new Date(c.expiresAt) > new Date()))
      .sort((a, b) => new Date(b.grantedAt).getTime() - new Date(a.grantedAt).getTime());

    if (validConsents.length === 0) {
      return { allowed: false, reason: 'No valid consent found' };
    }

    // Scope check is an EXACT (trimmed, case-insensitive) match against a
    // granted scope entry. The previous substring test in either direction
    // authorized empty actions ('' is a substring of everything) and vague
    // actions like 'read' against a 'read_conditions' grant.
    const normalizedAction = check.action.trim().toLowerCase();
    const validConsent = validConsents.find(c =>
      c.scope.some(scope => scope.trim().toLowerCase() === normalizedAction),
    );

    if (!validConsent) {
      return { allowed: false, reason: 'Action not within consent scope' };
    }

    // Log the consent check
    validConsent.auditLog.push({
      timestamp: new Date().toISOString(),
      action: 'CONSENT_CHECKED',
      actor: 'SYSTEM',
      details: `Checked consent for action: ${check.action}`,
    });

    return { allowed: true, consentId: validConsent.id };
  }

  async revokeConsent(consentId: string): Promise<boolean> {
    const consent = this.consents.get(consentId);
    if (!consent) return false;

    consent.granted = false;
    consent.auditLog.push({
      timestamp: new Date().toISOString(),
      action: 'CONSENT_REVOKED',
      actor: 'PATIENT',
      details: 'Consent revoked by patient',
    });

    return true;
  }

  getConsentHistory(patientId: string): ConsentRecord[] {
    return Array.from(this.consents.values())
      .filter(c => c.patientId === patientId)
      .sort((a, b) => new Date(b.grantedAt).getTime() - new Date(a.grantedAt).getTime());
  }
}

// ==================== MCP Server Implementation ====================
const consentManager = new ConsentManager();

const server = new Server(
  {
    name: 'atlas-mcp-consent',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
    },
  },
);

// List available tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'request_consent',
        description: 'Request patient consent for a specific action or data sharing',
        inputSchema: {
          type: 'object',
          properties: {
            patientId: { type: 'string', description: 'Patient identifier' },
            consentType: { 
              type: 'string', 
              enum: ['TREATMENT', 'RESEARCH', 'DATA_SHARING', 'EMERGENCY'],
              description: 'Type of consent being requested'
            },
            scope: { 
              type: 'array',
              items: { type: 'string' },
              description: 'Scope of activities covered by this consent'
            },
            expiration: { type: 'string', description: 'Optional expiration datetime (ISO format)' },
            providerId: { type: 'string', description: 'Healthcare provider requesting consent' },
            purpose: { type: 'string', description: 'Purpose of the consent request' },
          },
          required: ['patientId', 'consentType', 'scope', 'providerId', 'purpose'],
        },
      },
      {
        name: 'check_consent',
        description: 'Check if patient has granted consent for a specific action',
        inputSchema: {
          type: 'object',
          properties: {
            patientId: { type: 'string', description: 'Patient identifier' },
            consentType: { type: 'string', description: 'Type of consent to check' },
            action: { type: 'string', description: 'Specific action being performed' },
            context: { type: 'object', description: 'Additional context for the consent check' },
          },
          required: ['patientId', 'consentType', 'action'],
        },
      },
      {
        name: 'revoke_consent',
        description: 'Revoke a previously granted consent',
        inputSchema: {
          type: 'object',
          properties: {
            consentId: { type: 'string', description: 'Consent record identifier to revoke' },
          },
          required: ['consentId'],
        },
      },
      {
        name: 'get_consent_history',
        description: 'Get complete consent history for a patient',
        inputSchema: {
          type: 'object',
          properties: {
            patientId: { type: 'string', description: 'Patient identifier' },
          },
          required: ['patientId'],
        },
      },
    ],
  };
});

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case 'request_consent': {
        const consentRequest = ConsentRequestSchema.parse(args);
        const result = await consentManager.requestConsent(consentRequest);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                success: true,
                consent: {
                  id: result.id,
                  patientId: result.patientId,
                  consentType: result.consentType,
                  granted: result.granted,
                  grantedAt: result.grantedAt,
                  expiresAt: result.expiresAt,
                  scope: result.scope,
                },
              }, null, 2),
            },
          ],
        };
      }

      case 'check_consent': {
        const consentCheck = ConsentCheckSchema.parse(args);
        const result = await consentManager.checkConsent(consentCheck);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                success: true,
                allowed: result.allowed,
                consentId: result.consentId,
                reason: result.reason,
              }, null, 2),
            },
          ],
        };
      }

      case 'revoke_consent': {
        const { consentId } = args as { consentId: string };
        const success = await consentManager.revokeConsent(consentId);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                success,
                message: success ? 'Consent revoked successfully' : 'Consent not found',
              }, null, 2),
            },
          ],
        };
      }

      case 'get_consent_history': {
        const { patientId } = args as { patientId: string };
        const history = consentManager.getConsentHistory(patientId);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                success: true,
                consents: history.map(c => ({
                  id: c.id,
                  consentType: c.consentType,
                  granted: c.granted,
                  grantedAt: c.grantedAt,
                  expiresAt: c.expiresAt,
                  scope: c.scope,
                  purpose: c.purpose,
                  auditEntries: c.auditLog.length,
                })),
              }, null, 2),
            },
          ],
        };
      }

      default:
        throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
    }
  } catch (error) {
    if (error instanceof z.ZodError) {
      throw new McpError(
        ErrorCode.InvalidParams,
        `Invalid arguments: ${error.issues.map(e => `${e.path.join('.')}: ${e.message}`).join(', ')}`
      );
    }
    throw error;
  }
});

// ==================== Server Startup ====================
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('ATLAS MCP Consent Server running on stdio');
}

// Only start stdio transport when run directly, so the manager/schemas can
// be imported by tests without opening a server.
if (require.main === module) {
  main().catch((error) => {
    console.error('Server error:', error);
    process.exit(1);
  });
}
