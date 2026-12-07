import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  escapeHtml,
  renderLineupApprovedEmail,
  renderLineupRejectedEmail,
  renderLineupSubmittedEmail,
} from './emailTemplates.ts';

test('escapeHtml escapes markup and attribute characters', () => {
  assert.equal(
    escapeHtml(`<script>alert("x&y")</script>'`),
    '&lt;script&gt;alert(&quot;x&amp;y&quot;)&lt;/script&gt;&#39;',
  );
});

test('submitted email escapes all dynamic content', () => {
  const email = renderLineupSubmittedEmail({
    teamName: '<script>alert("team")</script>',
    homeName: 'Home & Away',
    awayName: 'Away "FC"',
    kickoffText: '<b>Saturday</b>',
    changeSummary: '2 <i>players</i> changed',
    actionUrl: 'https://example.com/matches/m1?review=t1&x="y"',
  });

  assert.match(email.subject, /Lineup approval needed/);
  assert.ok(!email.html.includes('<script>alert("team")</script>'));
  assert.ok(!email.html.includes('<b>Saturday</b>'));
  assert.ok(!email.html.includes('<i>players</i>'));
  assert.ok(email.html.includes('&lt;script&gt;alert(&quot;team&quot;)&lt;/script&gt;'));
  assert.ok(email.html.includes('Home &amp; Away'));
  assert.ok(email.html.includes('Away &quot;FC&quot;'));
  assert.ok(email.html.includes('&lt;b&gt;Saturday&lt;/b&gt;'));
  assert.ok(email.html.includes('2 &lt;i&gt;players&lt;/i&gt; changed'));
  assert.ok(
    email.html.includes(
      'href="https://example.com/matches/m1?review=t1&amp;x=&quot;y&quot;"',
    ),
  );
  assert.ok(!email.html.includes('undefined'));
});

test('approved email omits optional change summary', () => {
  const email = renderLineupApprovedEmail({
    teamName: 'Team A',
    homeName: 'Team A',
    awayName: 'Team B',
    kickoffText: 'Saturday at 5:00 pm',
    actionUrl: 'https://example.com/matches/m1',
  });

  assert.match(email.subject, /Lineup approved/);
  assert.ok(email.html.includes('Team A'));
  assert.ok(email.html.includes('Team B'));
  assert.ok(email.html.includes('Saturday at 5:00 pm'));
  assert.ok(!email.html.includes('Changes:'));
  assert.ok(!email.html.includes('undefined'));
});

test('rejected email escapes the reason and omits missing optionals', () => {
  const email = renderLineupRejectedEmail({
    teamName: 'Team A',
    homeName: 'Team A',
    awayName: 'Team B',
    kickoffText: '',
    reason: '<b>Wrong formation</b>',
    actionUrl: 'https://example.com/matches/m1?editLineup=t1',
  });

  assert.match(email.subject, /Lineup rejected/);
  assert.ok(email.html.includes('&lt;b&gt;Wrong formation&lt;/b&gt;'));
  assert.ok(!email.html.includes('<b>Wrong formation</b>'));
  assert.ok(!email.html.includes('Kickoff:'));
  assert.ok(!email.html.includes('Changes:'));
  assert.ok(!email.html.includes('undefined'));
});
