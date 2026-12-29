<?php

use App\DailyEstimate;
use App\Models\ToolUsage;
use Illuminate\Foundation\Testing\TestCase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schema;

class UsageTest extends TestCase
{
    private const NAV = ['Sec-Fetch-Mode' => 'navigate', 'Sec-Fetch-Dest' => 'document'];
    private const ID = '543210ab-1234-4abc-babc-123456789abc';
    private string $dist;

    protected function setUp(): void
    {
        parent::setUp();
        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));
        $this->assertSame(0, Artisan::call('migrate', ['--force' => true]));
        $this->dist = sys_get_temp_dir().'/vxcv-'.bin2hex(random_bytes(8));
        mkdir($this->dist);
        config(['tools.dist' => $this->dist]);
        file_put_contents($this->dist.'/tool-slugs.json', '["pdf","text"]');
        foreach (['index', 'pdf', 'text', 'terms', 'privacy', 'unlisted'] as $slug) {
            file_put_contents($this->dist.'/'.$slug.'.html', '<main>'.$slug.' {{ static }}</main>');
        }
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

    public function test_only_direct_tool_navigations_count(): void
    {
        foreach (['/', '/index.html', '/terms', '/privacy'] as $path) {
            $this->get($path, self::NAV)->assertOk()->assertHeaderMissing('Set-Cookie');
        }
        foreach (['/unknown', '/unlisted', '/markdown/s/abc', '/tool-slugs.json'] as $path) {
            $this->get($path, self::NAV)->assertNotFound();
        }
        $this->get('/text')->assertOk();
        $this->get('/text', ['Sec-Fetch-Mode' => 'cors', 'Sec-Fetch-Dest' => 'empty'])->assertOk();
        $this->get('/text', self::NAV + ['Sec-Purpose' => 'prefetch'])->assertOk();
        $this->get('/text', self::NAV + ['User-Agent' => 'monitor'])->assertOk();
        $this->head('/pdf', self::NAV)->assertOk();
        $this->assertSame(0, ToolUsage::count());
        $this->get('/pdf?ignored=anything', self::NAV)->assertOk()->assertHeaderMissing('Set-Cookie')
            ->assertSee('<main>pdf {{ static }}</main>', false)->assertDontSee('anything');
        $usage = ToolUsage::sole();
        $this->assertSame('pdf', $usage->tool);
        $this->assertSame(1, $usage->opens);
        $this->assertSame(0, $usage->opted_in_opens);
        $this->assertNull($usage->registers);
    }

    public function test_pages_work_before_database_setup_without_touching_counters(): void
    {
        config(['tools.usage' => false]);
        $this->withUnencryptedCookie('__Host-vxcv-count', self::ID);
        $this->get('/pdf', self::NAV)->assertOk()->assertHeader('X-VXCV-Usage', 'disabled')
            ->assertHeaderMissing('Set-Cookie')->assertSee('pdf');
        $this->assertSame(0, ToolUsage::count());
    }

    public function test_signal_or_invalid_consent_counts_opens_only(): void
    {
        $this->withUnencryptedCookie('__Host-vxcv-count', self::ID);
        $this->get('/pdf', self::NAV + ['DNT' => '1'])->assertOk();
        $this->get('/pdf', self::NAV + ['Sec-GPC' => '1'])->assertOk();
        $this->withUnencryptedCookie('__Host-vxcv-count', 'bad-value')->get('/pdf', self::NAV)->assertOk();
        $row = ToolUsage::sole();
        $this->assertSame(3, $row->opens);
        $this->assertSame(0, $row->opted_in_opens);
        $this->assertNull($row->registers);
    }

    public function test_consent_estimates_browsers_separately_per_tool_and_day(): void
    {
        $this->travelTo(\Illuminate\Support\Carbon::parse('2026-12-29 08:00', 'UTC'));
        $this->withUnencryptedCookie('__Host-vxcv-count', self::ID);
        foreach (['pdf', 'pdf', 'text'] as $slug) {
            $this->get('/'.$slug, self::NAV)->assertOk()->assertHeaderMissing('Set-Cookie');
        }
        $pdf = ToolUsage::where('tool', 'pdf')->sole();
        $this->assertSame(2, $pdf->opens);
        $this->assertSame(2, $pdf->opted_in_opens);
        $this->assertSame(1, $pdf->estimated_browsers);
        $this->assertSame(1024, strlen($pdf->registers));
        $this->assertStringNotContainsString(self::ID, $pdf->registers);
        $this->assertNotSame($pdf->registers, ToolUsage::where('tool', 'text')->sole()->registers);
        $this->assertSame(0, Artisan::call('usage:daily'));
        $this->assertStringContainsString('pdf', Artisan::output());
        $this->assertStringNotContainsString(self::ID, Artisan::output());
        $this->assertSame(1, Artisan::call('usage:daily', ['date' => '2026-02-29']));
        $this->travel(1)->day();
        $this->get('/pdf', self::NAV)->assertOk();
        $this->assertSame(3, ToolUsage::count());
        $this->assertSame(0, Artisan::call('usage:prune'));
        $this->assertNull($pdf->refresh()->registers);
        $this->assertSame(1, $pdf->estimated_browsers);
        $this->travel(2)->years();
        Artisan::call('usage:prune');
        $this->assertSame(0, ToolUsage::count());
    }

    public function test_rank_estimator_stays_near_known_population_without_storing_ids(): void
    {
        $registers = null;
        for ($i = 0; $i < 10000; $i++) {
            $registers = DailyEstimate::add($registers, '2026-12-29', 'pdf', (string) $i);
        }
        $this->assertEqualsWithDelta(10000, DailyEstimate::count($registers), 1000);
    }

    public function test_database_failure_does_not_prevent_tool_use(): void
    {
        Schema::drop('tool_usages');
        $this->get('/pdf', self::NAV)->assertOk()->assertSee('pdf')->assertHeaderMissing('Set-Cookie');
    }
}
