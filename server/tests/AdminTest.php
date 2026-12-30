<?php

use App\Models\ToolUsage;
use Illuminate\Foundation\Testing\TestCase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use PHPUnit\Framework\Attributes\TestWith;

class AdminTest extends TestCase
{
    private const ID = 'https://id.bherila.net';

    private const ACTIVE = ['contract_version' => 1, 'active' => true, 'subject' => 'user1', 'credential_version' => 2, 'recovery_epoch' => 1];

    private string $dist;

    protected function setUp(): void
    {
        parent::setUp();
        Http::preventStrayRequests();
        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));
        $this->assertSame(0, Artisan::call('migrate', ['--force' => true]));
        $this->dist = sys_get_temp_dir().'/vxcv-admin-'.bin2hex(random_bytes(8));
        mkdir($this->dist);
        config([
            'tools.dist' => $this->dist,
            'bherila-auth.oauth_client.client_id' => 'test-client',
            'bherila-auth.oauth_client.client_secret' => 'test-secret',
        ]);
        file_put_contents($this->dist.'/tool-names.json', '{"pdf":"PDF","text":"Text"}');
        file_put_contents($this->dist.'/tool-slugs.json', '["pdf","text"]');
        file_put_contents($this->dist.'/pdf.html', '<main>PDF</main>');
    }

    protected function tearDown(): void
    {
        if (isset($this->dist)) {
            foreach (glob($this->dist.'/*') as $file) {
                unlink($file);
            }
            rmdir($this->dist);
        }
        parent::tearDown();
    }

    public function test_incomplete_configuration_starts_no_session_or_login(): void
    {
        foreach ([[null, null, true], ['id', '', true], ['', 'secret', true], ['id', 'secret', false]] as [$id, $secret, $usage]) {
            config([
                'tools.usage' => $usage,
                'bherila-auth.oauth_client.client_id' => $id,
                'bherila-auth.oauth_client.client_secret' => $secret,
            ]);
            foreach (['/admin', '/admin/login', '/admin/callback', '/admin/analytics', '/admin/analytics/pdf'] as $url) {
                $this->get($url)->assertNotFound()->assertHeaderMissing('Set-Cookie')
                    ->assertHeader('Cache-Control', 'no-store, private')->assertDontSee('Daily opens');
            }
        }
        Http::assertNothingSent();
    }

    public function test_guests_must_sign_in_and_invalid_callbacks_are_rejected(): void
    {
        $this->get('/admin/analytics/pdf')->assertRedirect('/admin/login');
        $this->get('/admin/callback?code=invalid&state=invalid')->assertForbidden();
        $this->get('/admin')->assertRedirect('/admin/login');
        $this->get('/pdf')->assertOk()->assertHeaderMissing('Set-Cookie');
        Http::assertNothingSent();
    }

    private function login(array ...$responses): void
    {
        $status = Http::sequence();
        foreach ($responses as $response) {
            $status->push($response);
        }
        Http::fake([
            self::ID.'/oauth/token' => Http::response(['access_token' => 'test-token', 'token_type' => 'Bearer']),
            self::ID.'/api/oauth/user' => Http::response([
                'sub' => 'user1', 'email' => 'someone@example.test', 'name' => 'Somebody',
                'credential_version' => 2, 'recovery_epoch' => 1,
            ]),
            self::ID.'/api/reconciliation/identity-status' => $status,
        ]);
        $start = $this->get('/admin/login')->assertRedirect();
        $cookie = $start->getCookie('__Secure-vxcv-admin', false);
        $this->assertTrue($cookie->isSecure() && $cookie->isHttpOnly());
        $this->assertSame('/admin', $cookie->getPath());
        $this->assertSame('lax', $cookie->getSameSite());
        $location = $start->headers->get('Location');
        $this->assertStringStartsWith(self::ID.'/oauth/authorize?', $location);
        parse_str(parse_url($location, PHP_URL_QUERY), $query);
        $this->assertSame('https://vxcv.com/admin/callback', $query['redirect_uri']);
        $this->assertSame('S256', $query['code_challenge_method']);
        $this->get('/admin/callback?'.http_build_query(['code' => 'test-code', 'state' => $query['state']]))
            ->assertRedirect('/admin/analytics');
    }

    public function test_daily_estimates_are_only_shown_for_one_tool_and_navigation_does_not_count(): void
    {
        $this->travelTo(now('UTC')->setDate(2026, 12, 30)->startOfDay());
        foreach ([
            ['2026-12-30', 'pdf', 12, 4, 3],
            ['2026-12-30', 'text', 8, 4, 2],
            ['2026-12-24', 'pdf', 3, 0, 0],
            ['2026-12-23', 'text', 6, 0, 0],
            ['2026-12-16', 'text', 200, 0, 0],
        ] as [$day, $tool, $opens, $opted_in_opens, $estimated_browsers]) {
            ToolUsage::insert(compact('day', 'tool', 'opens', 'opted_in_opens', 'estimated_browsers'));
        }
        $this->login(self::ACTIVE, self::ACTIVE, self::ACTIVE);
        $this->get('/admin/analytics?days=7')->assertOk()->assertHeader('Cache-Control', 'no-store, private')
            ->assertViewHas('total', 23)->assertViewHas('opted', 8)->assertViewHas('previous', 6)
            ->assertViewHas('daily', fn ($daily) => count($daily) === 7 && $daily['2026-12-30']['browsers'] === null)
            ->assertSeeInOrder(['PDF', 'Text'])->assertDontSee('Est. browsers')->assertDontSee('someone@example.test');
        $this->get('/admin/analytics/pdf?days=7')->assertOk()
            ->assertViewHas('total', 15)->assertViewHas('opted', 4)->assertViewHas('previous', 0)
            ->assertViewHas('daily', fn ($daily) => $daily['2026-12-30']['browsers'] === 3)
            ->assertSee('Est. browsers')->assertDontSee('test-token');
        $this->get('/admin/analytics/unknown')->assertNotFound();
        $this->assertEquals(229, ToolUsage::sum('opens'));
        $this->post('/admin/logout')->assertRedirect('/');
        $this->get('/admin/analytics')->assertRedirect('/admin/login');
    }

    public function test_location_rankings_respect_tool_period_and_historical_opens(): void
    {
        $this->travelTo(now('UTC')->setDate(2026, 12, 30)->startOfDay());
        foreach ([
            ['2026-12-30', 'pdf', 'US', 'Portland', 5],
            ['2026-12-29', 'pdf', 'US', 'Portland', 2],
            ['2026-12-30', 'pdf', 'GB', 'Portland', 1],
            ['2026-12-30', 'text', 'US', '', 3],
            ['2026-12-23', 'pdf', 'FR', 'Paris', 8],
            ['2026-12-30', 'retired', 'DE', 'Berlin', 100],
        ] as [$day, $tool, $country, $city, $opens]) {
            DB::table('location_usages')->insert(compact('day', 'tool', 'country', 'city', 'opens'));
            ToolUsage::query()->upsert([compact('day', 'tool', 'opens')], ['day', 'tool'], ['opens' => DB::raw('opens + '.$opens)]);
        }
        ToolUsage::insert(['day' => '2026-12-26', 'tool' => 'pdf', 'opens' => 2]);
        $this->get('/admin/analytics')->assertRedirect('/admin/login')->assertDontSee('Portland');
        $this->login(self::ACTIVE, self::ACTIVE, self::ACTIVE);
        $this->get('/admin/analytics?days=7')->assertOk()
            ->assertSee('11 of 13')->assertSee('8 of 13')->assertDontSee('Berlin')->assertDontSee('Paris')
            ->assertSee('76.9%')->assertSee('53.8%');
        $this->get('/admin/analytics/pdf?days=7')->assertOk()
            ->assertSee('8 of 10')->assertSee('70.0%')->assertDontSee('Paris')
            ->assertSeeInOrder(['Portland, US', 'Portland, GB']);
        $this->get('/admin/analytics/pdf?days=30')->assertOk()
            ->assertSeeInOrder(['Paris, FR', 'Portland, US'])->assertDontSee('Berlin');
    }

    public function test_location_coverage_includes_cities_outside_the_top_ten(): void
    {
        $day = now('UTC')->toDateString();
        ToolUsage::insert(['day' => $day, 'tool' => 'pdf', 'opens' => 11]);
        foreach (range('A', 'K') as $letter) {
            DB::table('location_usages')->insert([
                'day' => $day, 'tool' => 'pdf', 'country' => 'US', 'city' => 'City '.$letter, 'opens' => 1,
            ]);
        }
        $this->login(self::ACTIVE);
        $this->get('/admin/analytics?days=90')->assertOk()
            ->assertSee('11 of 11 opens with a city estimate')->assertSee('City J, US')->assertDontSee('City K, US');
    }

    public function test_recheck_grants_and_fail_closed_when_status_is_unavailable(): void
    {
        $this->login(self::ACTIVE, [], ['contract_version' => 1, 'active' => false]);
        $this->get('/admin?days=800')->assertOk()->assertViewHas('days', 30)->assertSee('No opens recorded');
        $this->get('/admin')->assertStatus(503)->assertDontSee('Daily opens');
        $this->get('/admin')->assertForbidden()->assertDontSee('Daily opens');
        $this->get('/admin')->assertRedirect('/admin/login');
    }

    #[TestWith(['credential_version'])]
    #[TestWith(['recovery_epoch'])]
    public function test_recovery_or_credential_change_ends_access(string $field): void
    {
        $this->login([$field => 3] + self::ACTIVE);
        $this->get('/admin')->assertForbidden()->assertDontSee('Daily opens');
    }

    public function test_login_expires_even_during_use(): void
    {
        $this->login(self::ACTIVE);
        $this->travel(25)->minutes();
        $this->get('/admin?days=90')->assertOk()->assertViewHas('days', 90);
        $this->travel(6)->minutes();
        $this->get('/admin')->assertRedirect('/admin/login');
    }
}
