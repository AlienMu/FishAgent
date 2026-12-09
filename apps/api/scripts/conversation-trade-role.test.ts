import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import {
  CONVERSATION_BUYER_ROLE_IGNORED,
  CONVERSATION_ROLE_UNVERIFIED,
  ConversationTradeRoleResolver,
  evaluateSellerAutoReplyRoleGate,
  resolveAndPersistConversationTradeRole,
} from '../src/conversation-trade-role.js';
import { AUTO_REPLY_SEND_OUTBOX_SCOPE, ReliableExternalAutoReplySender } from '../src/auto-reply-outbox.js';
import { XianyuImService } from '../src/xianyu-im-service.js';
import type { XianyuMtopClient } from '../src/xianyu-mtop.js';

function createTestRuntime(overrides: Record<string, string> = {}) {
  return createApp(loadConfig({
    AUTO_REPLY_AGENT_SEND_DELAY_SECONDS: '0',
    HOST: '127.0.0.1',
    PORT: '0',
    DATABASE_URL: '',
    REDIS_URL: '',
    ALLOW_IN_MEMORY: 'true',
    COOKIE_SECURE: 'false',
    XIANYU_QR_MODE: 'stub',
    AGENT_RUNTIME: 'in-process',
    API_KEY: 'test-key',
    AUTO_REPLY_MODEL_ENABLED: 'false',
    AUTO_REPLY_SEND_MODE: 'simulate',
    ...overrides,
  }));
}

test('resolves seller role when item detail sellerId matches current account', async () => {
  const runtime = createTestRuntime();
  try {
    const admin = await runtime.store.createAdmin({ email: 'seller-role@example.com', passwordHash: 'hash', displayName: 'Seller' });
    const account = await runtime.store.createAccount({ adminId: admin.id, platform: 'xianyu', sellerRef: '1000010001' });
    const resolver = new ConversationTradeRoleResolver(runtime.store, {
      lookupItemSeller: async () => ({ sellerId: '1000010001' }),
    });
    const resolved = await resolver.resolve({
      adminId: admin.id,
      accountId: account.id,
      peerRef: '99887766',
      itemRef: '9000000000001',
    });
    assert.equal(resolved.tradeRole, 'seller');
    assert.equal(resolved.tradeRoleSource, 'item_detail');
    assert.equal(resolved.itemSellerRef, '1000010001');
    assert.equal(resolved.tradeRoleItemRef, '9000000000001');
  } finally {
    await runtime.close();
  }
});

test('resolves buyer role when item detail sellerId belongs to peer', async () => {
  const runtime = createTestRuntime();
  try {
    const admin = await runtime.store.createAdmin({ email: 'buyer-role@example.com', passwordHash: 'hash', displayName: 'Buyer' });
    const account = await runtime.store.createAccount({ adminId: admin.id, platform: 'xianyu', sellerRef: '1000010001' });
    const resolver = new ConversationTradeRoleResolver(runtime.store, {
      lookupItemSeller: async () => ({ sellerId: '2000020002' }),
    });
    const resolved = await resolver.resolve({
      adminId: admin.id,
      accountId: account.id,
      peerRef: '2000020002',
      itemRef: '9000000000001',
    });
    assert.equal(resolved.tradeRole, 'buyer');
    assert.equal(resolved.tradeRoleSource, 'item_detail');
    assert.equal(resolved.itemSellerRef, '2000020002');
  } finally {
    await runtime.close();
  }
});

test('fails closed to unknown when item is missing, deleted, or evidence conflicts', async () => {
  const runtime = createTestRuntime();
  try {
    const admin = await runtime.store.createAdmin({ email: 'unknown-conflict@example.com', passwordHash: 'hash', displayName: 'Admin' });
    const account = await runtime.store.createAccount({ adminId: admin.id, platform: 'xianyu', sellerRef: '1000010001' });

    const notFoundResolver = new ConversationTradeRoleResolver(runtime.store, {
      lookupItemSeller: async () => ({ notFound: true }),
    });
    const missingItem = await notFoundResolver.resolve({
      adminId: admin.id,
      accountId: account.id,
      peerRef: '3000030003',
      itemRef: undefined,
    });
    assert.equal(missingItem.tradeRole, 'unknown');
    assert.equal(missingItem.tradeRoleSource, 'unresolved');

    const deletedItem = await notFoundResolver.resolve({
      adminId: admin.id,
      accountId: account.id,
      peerRef: '3000030003',
      itemRef: '9000000000002',
    });
    assert.equal(deletedItem.tradeRole, 'unknown');
    assert.equal(deletedItem.tradeRoleSource, 'unresolved');

    // Conflict: own_product claims seller, but item_detail returns a different sellerId
    await runtime.store.createProduct({
      adminId: admin.id,
      accountId: account.id,
      externalProductRef: '1099000000001',
      title: '冲突测试商品',
      status: 'published',
    });
    const conflictResolver = new ConversationTradeRoleResolver(runtime.store, {
      lookupItemSeller: async () => ({ sellerId: '88888888' }),
    });
    const conflict = await conflictResolver.resolve({
      adminId: admin.id,
      accountId: account.id,
      peerRef: '88888888',
      itemRef: '1099000000001',
    });
    assert.equal(conflict.tradeRole, 'unknown');
    assert.equal(conflict.tradeRoleSource, 'conflict');
  } finally {
    await runtime.close();
  }
});

test('same peer switching from seller item to buyer item invalidates old role and blocks auto-reply', async () => {
  const runtime = createTestRuntime();
  try {
    const admin = await runtime.store.createAdmin({ email: 'role-switch@example.com', passwordHash: 'hash', displayName: 'Switch' });
    const account = await runtime.store.createAccount({ adminId: admin.id, platform: 'xianyu', sellerRef: '1000010001' });
    const peerId = '555666777';
    const myItemId = '1000000000011';
    const peerItemId = '1000000000022';

    // Account owns myItemId and even has a historical sold order from peerId for myItemId
    await runtime.store.createProduct({
      adminId: admin.id,
      accountId: account.id,
      externalProductRef: myItemId,
      title: '我卖的商品',
      status: 'published',
    });
    await runtime.store.createOrder({
      adminId: admin.id,
      order: {
        orderNo: 'ORDER-MINE-1',
        accountId: account.id,
        buyerId: peerId,
        itemId: myItemId,
        itemTitle: '我卖的商品',
        amountMinor: 1000,
        paymentStatus: 'paid',
        orderStatus: 'open',
        deliveryStatus: 'pending',
        afterSalesStatus: 'none',
        deliveryType: 'manual',
      },
    });

    const fakeMtop = {
      fetchChatUserInfo: async () => ({ success: false, accountInvalid: false }),
      fetchItemDetailForRoleLookup: async (_a: string, _b: string, itemRef: string) => {
        if (itemRef === myItemId) return { sellerId: '1000010001' };
        if (itemRef === peerItemId) return { sellerId: peerId };
        return { notFound: true };
      },
    } as unknown as XianyuMtopClient;

    const resolver = new ConversationTradeRoleResolver(runtime.store, {
      lookupItemSeller: (a, b, itemRef) => fakeMtop.fetchItemDetailForRoleLookup(a, b, itemRef),
    });
    const imService = new XianyuImService(runtime.store, fakeMtop, runtime.messages, runtime.autoReply, undefined, undefined, undefined, undefined, undefined, undefined, resolver);

    // 1. Peer asks about MY item -> resolved as seller -> auto-reply succeeds
    const first = await imService.handleExternalEvent(admin.id, {
      accountId: account.id,
      externalConversationRef: 'shared-peer-conv',
      externalMessageRef: 'msg-sell-1.PNM',
      senderRef: peerId,
      senderName: '双向交易用户',
      itemRef: myItemId,
      itemTitle: '我卖的商品',
      direction: 'inbound',
      bodyType: 'text',
      bodyText: '有货吗',
      occurredAt: '2026-12-09T08:00:00.000Z',
    });
    assert.equal(first.autoReply?.run.status, 'persisted');
    assert.equal(first.autoReply?.run.decision, 'replied');
    const convAfterFirst = await runtime.store.findConversationByExternalRef(admin.id, account.id, 'shared-peer-conv');
    assert.equal(convAfterFirst?.tradeRole, 'seller');
    assert.equal(convAfterFirst?.tradeRoleItemRef, myItemId);

    // 2. Same peer now messages about THEIR item -> role flips to buyer -> NO auto-reply!
    const second = await imService.handleExternalEvent(admin.id, {
      accountId: account.id,
      externalConversationRef: 'shared-peer-conv',
      externalMessageRef: 'msg-buy-2.PNM',
      senderRef: peerId,
      senderName: '双向交易用户',
      itemRef: peerItemId,
      itemTitle: '对方卖的商品',
      direction: 'inbound',
      bodyType: 'text',
      bodyText: '亲，这个今天就能发顺丰',
      occurredAt: '2026-12-09T08:05:00.000Z',
    });
    assert.equal(second.created, true);
    assert.equal(second.autoReply, undefined);
    const convAfterSecond = await runtime.store.findConversationByExternalRef(admin.id, account.id, 'shared-peer-conv');
    assert.equal(convAfterSecond?.tradeRole, 'buyer');
    assert.equal(convAfterSecond?.tradeRoleItemRef, peerItemId);
    assert.equal(convAfterSecond?.itemSellerRef, peerId);

    // 3. Even direct AutoReplyService.processInbound on the second message MUST skip with CONVERSATION_BUYER_ROLE_IGNORED
    const secondMsg = await runtime.store.findMessageByExternalRef(admin.id, convAfterSecond!.id, 'msg-buy-2.PNM');
    const directRun = await runtime.autoReply.processInbound({
      adminId: admin.id,
      conversationId: convAfterSecond!.id,
      inboundMessageId: secondMsg!.id,
      requestId: 'direct-buy-check',
      traceId: 'direct-buy-check',
    });
    assert.equal(directRun.run.status, 'skipped');
    assert.equal(directRun.run.failureCode, CONVERSATION_BUYER_ROLE_IGNORED);
    assert.equal(directRun.outboundMessage, undefined);
  } finally {
    await runtime.close();
  }
});

test('AutoReplyService, OutboxSender, and beforeSend fence all fail closed on buyer/unknown roles and mid-flight disable', async () => {
  const runtime = createTestRuntime();
  try {
    const admin = await runtime.store.createAdmin({ email: 'gates@example.com', passwordHash: 'hash', displayName: 'Gates' });
    const account = await runtime.store.createAccount({ adminId: admin.id, platform: 'xianyu', sellerRef: '1000010001' });

    const buyerConv = await runtime.store.upsertExternalConversation({
      adminId: admin.id,
      accountId: account.id,
      externalConversationRef: 'conv-buyer-1',
      buyerRef: '2000020002',
      buyerDisplayName: '我是卖家对方',
      itemRef: '9000000000001',
      tradeRole: 'buyer',
      tradeRoleSource: 'item_detail',
      tradeRoleItemRef: '9000000000001',
      itemSellerRef: '2000020002',
    });
    const unknownConv = await runtime.store.upsertExternalConversation({
      adminId: admin.id,
      accountId: account.id,
      externalConversationRef: 'conv-unknown-1',
      buyerRef: '3000030003',
      buyerDisplayName: '已删商品对方',
      itemRef: '9000000000002',
    });
    assert.equal(unknownConv.tradeRole, 'unknown');

    const buyerInbound = (await runtime.messages.createMessage({
      adminId: admin.id,
      conversationId: buyerConv.id,
      direction: 'inbound',
      senderRole: 'buyer',
      bodyType: 'text',
      bodyText: '已经给你发出啦',
      source: 'system',
      requestId: 'req-b1',
      traceId: 'trc-b1',
    })).message;
    const unknownInbound = (await runtime.messages.createMessage({
      adminId: admin.id,
      conversationId: unknownConv.id,
      direction: 'inbound',
      senderRole: 'buyer',
      bodyType: 'text',
      bodyText: '你好',
      source: 'system',
      requestId: 'req-u1',
      traceId: 'trc-u1',
    })).message;

    // AutoReplyService rejects both
    const buyerRes = await runtime.autoReply.processInbound({ adminId: admin.id, conversationId: buyerConv.id, inboundMessageId: buyerInbound.messageId });
    assert.equal(buyerRes.run.status, 'skipped');
    assert.equal(buyerRes.run.failureCode, CONVERSATION_BUYER_ROLE_IGNORED);

    const unknownRes = await runtime.autoReply.processInbound({ adminId: admin.id, conversationId: unknownConv.id, inboundMessageId: unknownInbound.messageId });
    assert.equal(unknownRes.run.status, 'skipped');
    assert.equal(unknownRes.run.failureCode, CONVERSATION_ROLE_UNVERIFIED);

    // OutboxSender rejects and dead-letters buyer, unknown, and disabled without calling sendExternal
    let externalCalls = 0;
    let autoReplyEnabled = true;
    const outboxSender = new ReliableExternalAutoReplySender(runtime.store, runtime.messages, async () => {
      externalCalls += 1;
      return { externalMessageRef: 'should-never-send.PNM' };
    }, {
      assertAutoReplyEnabled: async () => {
        if (!autoReplyEnabled) throw new Error('AUTO_REPLY_DISABLED');
      },
    });

    await assert.rejects(() => outboxSender.send({
      adminId: admin.id,
      accountId: account.id,
      requestId: 'outbox-buyer-1',
      conversation: buyerConv,
      recipientRef: buyerConv.buyerRef,
      text: '不该发出',
      mode: 'live',
      traceId: 'trace-buyer-1',
    }), /CONVERSATION_BUYER_ROLE_IGNORED/);
    assert.equal((await runtime.store.getAutoReplyOutbox('auto_reply_send', 'outbox-buyer-1'))?.status, 'dead_lettered');

    await assert.rejects(() => outboxSender.send({
      adminId: admin.id,
      accountId: account.id,
      requestId: 'outbox-unknown-1',
      conversation: unknownConv,
      recipientRef: unknownConv.buyerRef,
      text: '不该发出',
      mode: 'live',
      traceId: 'trace-unknown-1',
    }), /CONVERSATION_ROLE_UNVERIFIED/);
    assert.equal((await runtime.store.getAutoReplyOutbox('auto_reply_send', 'outbox-unknown-1'))?.status, 'retryable');

    // Seller conversation blocked if auto-reply was disabled before outbox executes
    const sellerConv = await runtime.store.upsertExternalConversation({
      adminId: admin.id,
      accountId: account.id,
      externalConversationRef: 'conv-seller-1',
      buyerRef: '9999991',
      itemRef: '1000000000099',
      tradeRole: 'seller',
      tradeRoleSource: 'item_detail',
      tradeRoleItemRef: '1000000000099',
      itemSellerRef: '1000010001',
    });
    autoReplyEnabled = false;
    await assert.rejects(() => outboxSender.send({
      adminId: admin.id,
      accountId: account.id,
      requestId: 'outbox-disabled-1',
      conversation: sellerConv,
      recipientRef: sellerConv.buyerRef,
      text: '关闭后不该发出',
      mode: 'live',
      traceId: 'trace-disabled-1',
    }), /AUTO_REPLY_DISABLED/);
    assert.equal((await runtime.store.getAutoReplyOutbox('auto_reply_send', 'outbox-disabled-1'))?.status, 'dead_lettered');
    assert.equal(externalCalls, 0);

    // Gate check rejects stale tradeRoleItemRef
    const staleGate = evaluateSellerAutoReplyRoleGate({
      tradeRole: 'seller',
      tradeRoleSource: 'item_detail',
      tradeRoleItemRef: '1000000000099',
      itemRef: '1000000000888',
    });
    assert.equal(staleGate.allowed, false);
    assert.equal(staleGate.code, CONVERSATION_ROLE_UNVERIFIED);

    // Gate check requires item binding whenever an effective itemRef is present (matches isStoredTradeRoleFresh)
    const itemlessSoldOrder = {
      tradeRole: 'seller' as const,
      tradeRoleSource: 'sold_order' as const,
      tradeRoleItemRef: undefined,
      itemRef: undefined,
    };
    assert.equal(evaluateSellerAutoReplyRoleGate(itemlessSoldOrder).allowed, true);
    const soldOrderWithNewItem = evaluateSellerAutoReplyRoleGate(itemlessSoldOrder, '1000000000555');
    assert.equal(soldOrderWithNewItem.allowed, false);
    assert.equal(soldOrderWithNewItem.code, CONVERSATION_ROLE_UNVERIFIED);

    const sellerMissingBoundItem = evaluateSellerAutoReplyRoleGate({
      tradeRole: 'seller',
      tradeRoleSource: 'item_detail',
      tradeRoleItemRef: undefined,
      itemRef: '1000000000555',
    });
    assert.equal(sellerMissingBoundItem.allowed, false);
    assert.equal(sellerMissingBoundItem.code, CONVERSATION_ROLE_UNVERIFIED);

    const staleBuyerRole = evaluateSellerAutoReplyRoleGate({
      tradeRole: 'buyer',
      tradeRoleSource: 'item_detail',
      tradeRoleItemRef: '1000000000099',
      itemRef: '1000000000888',
    });
    assert.equal(staleBuyerRole.allowed, false);
    assert.equal(staleBuyerRole.code, CONVERSATION_ROLE_UNVERIFIED);
  } finally {
    await runtime.close();
  }
});

test('outbox recovery preserves pending jobs awaiting role backfill and resolves unknown roles on demand', async () => {
  const runtime = createTestRuntime();
  try {
    const admin = await runtime.store.createAdmin({ email: 'outbox-backfill@example.com', passwordHash: 'hash', displayName: 'Backfill' });
    const account = await runtime.store.createAccount({ adminId: admin.id, platform: 'xianyu', sellerRef: '1000010001' });

    // 1. Pre-upgrade pending outbox job on an unknown conversation stays pending until backfilled to seller
    const preUpgradeConv = await runtime.store.upsertExternalConversation({
      adminId: admin.id,
      accountId: account.id,
      externalConversationRef: 'conv-pre-upgrade-seller',
      buyerRef: '4000040004',
      itemRef: '1000000000777',
    });
    assert.equal(preUpgradeConv.tradeRole, 'unknown');
    const inbound = (await runtime.messages.createMessage({
      adminId: admin.id,
      conversationId: preUpgradeConv.id,
      direction: 'inbound',
      senderRole: 'buyer',
      bodyType: 'text',
      bodyText: '什么时候发货',
      source: 'system',
      requestId: 'req-pre-1',
      traceId: 'trc-pre-1',
    })).message;
    const preRun = await runtime.store.createAutoReplyRun({
      adminId: admin.id,
      accountId: account.id,
      conversationId: preUpgradeConv.id,
      inboundMessageId: inbound.messageId,
      intent: 'logistics',
      decision: 'replied',
      status: 'generated',
      inputDigest: 'digest-pre-1',
    });
    await runtime.store.enqueueAutoReplyOutbox({
      scope: AUTO_REPLY_SEND_OUTBOX_SCOPE,
      aggregateType: 'auto_reply_run',
      aggregateId: preRun.id,
      operation: 'send_text',
      idempotencyKey: 'pre-upgrade-send-1',
      traceId: 'trc-pre-1',
      payload: {
        adminId: admin.id,
        accountId: account.id,
        conversationId: preUpgradeConv.id,
        recipientRef: preUpgradeConv.buyerRef,
        text: '今天下午发货',
        requestId: 'pre-upgrade-send-1',
        traceId: 'trc-pre-1',
        runId: preRun.id,
        inboundMessageId: inbound.messageId,
        conversation: {
          id: preUpgradeConv.id,
          accountId: preUpgradeConv.accountId,
          buyerRef: preUpgradeConv.buyerRef,
          externalConversationRef: preUpgradeConv.externalConversationRef,
        },
      },
    });

    const sentPayloads: string[] = [];
    const deferredSender = new ReliableExternalAutoReplySender(runtime.store, runtime.messages, async (input) => {
      sentPayloads.push(input.requestId);
      return { externalMessageRef: `ext:${input.requestId}` };
    });

    // Before backfill: recoverRun must NOT send and must NOT dead-letter
    const beforeBackfill = await deferredSender.recoverRun({ adminId: admin.id, runId: preRun.id });
    assert.deepEqual(beforeBackfill.outboundMessageIds, []);
    assert.deepEqual(sentPayloads, []);
    assert.equal((await runtime.store.getAutoReplyOutbox(AUTO_REPLY_SEND_OUTBOX_SCOPE, 'pre-upgrade-send-1'))?.status, 'pending');

    // Replay on AutoReplyService while still unknown must also preserve pending outbox job
    const replayWhileUnknown = await runtime.autoReply.processInbound({
      adminId: admin.id,
      conversationId: preUpgradeConv.id,
      inboundMessageId: inbound.messageId,
      requestId: 'pre-upgrade-send-1',
      traceId: 'trc-pre-1',
    });
    assert.equal(replayWhileUnknown.outboundMessage, undefined);
    assert.equal((await runtime.store.getAutoReplyOutbox(AUTO_REPLY_SEND_OUTBOX_SCOPE, 'pre-upgrade-send-1'))?.status, 'pending');

    // After backfill marks conversation as seller: recoverRun sends and persists the pending reply
    await runtime.store.updateConversationTradeRole({
      adminId: admin.id,
      conversationId: preUpgradeConv.id,
      tradeRole: 'seller',
      tradeRoleSource: 'item_detail',
      tradeRoleItemRef: '1000000000777',
      itemSellerRef: '1000010001',
      tradeRoleVerifiedAt: new Date().toISOString(),
    });
    const afterBackfill = await deferredSender.recoverRun({ adminId: admin.id, runId: preRun.id });
    assert.equal(afterBackfill.outboundMessageIds.length, 1);
    assert.deepEqual(sentPayloads, ['pre-upgrade-send-1']);
    assert.equal((await runtime.store.getAutoReplyOutbox(AUTO_REPLY_SEND_OUTBOX_SCOPE, 'pre-upgrade-send-1'))?.status, 'succeeded');

    // 2. Outbox sender wired with tradeRoleResolver resolves unknown conversations on demand
    const onDemandResolver = new ConversationTradeRoleResolver(runtime.store, {
      lookupItemSeller: async (_a, _b, itemRef) => {
        if (itemRef === '1000000000881') return { sellerId: '1000010001' };
        if (itemRef === '1000000000882') return { sellerId: '5000050005' };
        return {};
      },
    });
    const resolvingSender = new ReliableExternalAutoReplySender(runtime.store, runtime.messages, async (input) => {
      sentPayloads.push(input.requestId);
      return { externalMessageRef: `ext:${input.requestId}` };
    }, {
      resolveConversationTradeRole: (reqAdminId, conversation) => resolveAndPersistConversationTradeRole(runtime.store, onDemandResolver, reqAdminId, conversation),
    });

    const sellerUnknownConv = await runtime.store.upsertExternalConversation({
      adminId: admin.id,
      accountId: account.id,
      externalConversationRef: 'conv-ondemand-seller',
      buyerRef: '4000040005',
      itemRef: '1000000000881',
    });
    const sellerInbound = (await runtime.messages.createMessage({
      adminId: admin.id,
      conversationId: sellerUnknownConv.id,
      direction: 'inbound',
      senderRole: 'buyer',
      bodyType: 'text',
      bodyText: '还在吗',
      source: 'system',
      requestId: 'req-od-s1',
      traceId: 'trc-od-s1',
    })).message;
    const sellerRun = await runtime.store.createAutoReplyRun({
      adminId: admin.id,
      accountId: account.id,
      conversationId: sellerUnknownConv.id,
      inboundMessageId: sellerInbound.messageId,
      intent: 'availability',
      decision: 'replied',
      status: 'generated',
      inputDigest: 'digest-od-s1',
    });
    await runtime.store.enqueueAutoReplyOutbox({
      scope: AUTO_REPLY_SEND_OUTBOX_SCOPE,
      aggregateType: 'auto_reply_run',
      aggregateId: sellerRun.id,
      operation: 'send_text',
      idempotencyKey: 'ondemand-seller-send',
      traceId: 'trc-od-s1',
      payload: {
        adminId: admin.id,
        accountId: account.id,
        conversationId: sellerUnknownConv.id,
        recipientRef: sellerUnknownConv.buyerRef,
        text: '在的，可以直接拍',
        requestId: 'ondemand-seller-send',
        traceId: 'trc-od-s1',
        runId: sellerRun.id,
        inboundMessageId: sellerInbound.messageId,
        conversation: {
          id: sellerUnknownConv.id,
          accountId: sellerUnknownConv.accountId,
          buyerRef: sellerUnknownConv.buyerRef,
          externalConversationRef: sellerUnknownConv.externalConversationRef,
        },
      },
    });
    const resolvedSellerRecovery = await resolvingSender.recoverRun({ adminId: admin.id, runId: sellerRun.id });
    assert.equal(resolvedSellerRecovery.outboundMessageIds.length, 1);
    assert.equal((await runtime.store.getConversation(admin.id, sellerUnknownConv.id))?.tradeRole, 'seller');
    assert.equal((await runtime.store.getAutoReplyOutbox(AUTO_REPLY_SEND_OUTBOX_SCOPE, 'ondemand-seller-send'))?.status, 'succeeded');

    const buyerUnknownConv = await runtime.store.upsertExternalConversation({
      adminId: admin.id,
      accountId: account.id,
      externalConversationRef: 'conv-ondemand-buyer',
      buyerRef: '5000050005',
      itemRef: '1000000000882',
    });
    const buyerInbound = (await runtime.messages.createMessage({
      adminId: admin.id,
      conversationId: buyerUnknownConv.id,
      direction: 'inbound',
      senderRole: 'buyer',
      bodyType: 'text',
      bodyText: '已发货请查收',
      source: 'system',
      requestId: 'req-od-b1',
      traceId: 'trc-od-b1',
    })).message;
    const buyerRun = await runtime.store.createAutoReplyRun({
      adminId: admin.id,
      accountId: account.id,
      conversationId: buyerUnknownConv.id,
      inboundMessageId: buyerInbound.messageId,
      intent: 'logistics',
      decision: 'replied',
      status: 'generated',
      inputDigest: 'digest-od-b1',
    });
    await runtime.store.enqueueAutoReplyOutbox({
      scope: AUTO_REPLY_SEND_OUTBOX_SCOPE,
      aggregateType: 'auto_reply_run',
      aggregateId: buyerRun.id,
      operation: 'send_text',
      idempotencyKey: 'ondemand-buyer-send',
      traceId: 'trc-od-b1',
      payload: {
        adminId: admin.id,
        accountId: account.id,
        conversationId: buyerUnknownConv.id,
        recipientRef: buyerUnknownConv.buyerRef,
        text: '不该发出给卖家',
        requestId: 'ondemand-buyer-send',
        traceId: 'trc-od-b1',
        runId: buyerRun.id,
        inboundMessageId: buyerInbound.messageId,
        conversation: {
          id: buyerUnknownConv.id,
          accountId: buyerUnknownConv.accountId,
          buyerRef: buyerUnknownConv.buyerRef,
          externalConversationRef: buyerUnknownConv.externalConversationRef,
        },
      },
    });
    const resolvedBuyerRecovery = await resolvingSender.recoverRun({ adminId: admin.id, runId: buyerRun.id });
    assert.deepEqual(resolvedBuyerRecovery.outboundMessageIds, []);
    assert.equal((await runtime.store.getConversation(admin.id, buyerUnknownConv.id))?.tradeRole, 'buyer');
    assert.equal((await runtime.store.getAutoReplyOutbox(AUTO_REPLY_SEND_OUTBOX_SCOPE, 'ondemand-buyer-send'))?.status, 'dead_lettered');
    assert.deepEqual(sentPayloads, ['pre-upgrade-send-1', 'ondemand-seller-send']);
  } finally {
    await runtime.close();
  }
});

test('multi-account isolation: product owned by account A does not authorize seller role on account B', async () => {
  const runtime = createTestRuntime();
  try {
    const adminA = await runtime.store.createAdmin({ email: 'admin-a@example.com', passwordHash: 'hash', displayName: 'A' });
    const accountA = await runtime.store.createAccount({ adminId: adminA.id, platform: 'xianyu', sellerRef: '111111' });
    const adminB = await runtime.store.createAdmin({ email: 'admin-b@example.com', passwordHash: 'hash', displayName: 'B' });
    const accountB = await runtime.store.createAccount({ adminId: adminB.id, platform: 'xianyu', sellerRef: '222222' });

    await runtime.store.createProduct({
      adminId: adminA.id,
      accountId: accountA.id,
      externalProductRef: '7777777777',
      title: 'A的商品',
      status: 'published',
    });

    const resolver = new ConversationTradeRoleResolver(runtime.store);
    const resolvedForA = await resolver.resolve({
      adminId: adminA.id,
      accountId: accountA.id,
      peerRef: '222222',
      itemRef: '7777777777',
    });
    const resolvedForB = await resolver.resolve({
      adminId: adminB.id,
      accountId: accountB.id,
      peerRef: '111111',
      itemRef: '7777777777',
    });
    assert.equal(resolvedForA.tradeRole, 'seller');
    assert.equal(resolvedForB.tradeRole, 'unknown');
  } finally {
    await runtime.close();
  }
});
