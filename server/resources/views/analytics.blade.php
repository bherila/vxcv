<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>{{ $names[$tool] ?? 'All tools' }} · Analytics · vxcv</title>
    <link rel="icon" href="/favicon.svg">
    <script src="/theme.js"></script>
    <link rel="stylesheet" href="/styles.css?v=8">
    <link rel="stylesheet" href="/admin.css?v=1">
</head>
<body class="analytics">
<header>
    <a href="/" class="brand"><img src="/favicon.svg" width="28" height="28" alt="">vxcv</a>
    <span>Analytics</span>
    <form method="post" action="/admin/logout">@csrf<button>Sign out</button></form>
</header>
<main>
    @if ($tool !== null)
        <a href="/admin/analytics?days={{ $days }}">← All tools</a>
    @endif
    <div class="report-heading">
        <div>
            <h1>{{ $names[$tool] ?? 'All tools' }}</h1>
            <p>{{ $start }} – {{ $end }} · UTC</p>
        </div>
        <nav aria-label="Reporting period">
            @foreach ([7, 30, 90] as $period)
                <a href="?days={{ $period }}" @if ($days === $period) aria-current="page" @endif>{{ $period }} days</a>
            @endforeach
        </nav>
    </div>
    <dl>
        <div>
            <dt>Opens</dt>
            <dd>{{ number_format($total) }}</dd>
            <dd>{{ number_format($previous) }} in the prior {{ $days }} days</dd>
        </div>
        <div>
            <dt>Today</dt>
            <dd>{{ number_format($daily[$end]['opens']) }}</dd>
            <dd>Since midnight UTC</dd>
        </div>
        <div>
            <dt>Opted-in opens</dt>
            <dd>{{ number_format($opted) }}</dd>
            <dd>{{ $total ? number_format(100 * $opted / $total, 1).'% of opens' : 'No opens recorded' }}</dd>
        </div>
    </dl>
    <section class="trend" aria-labelledby="trend">
        <h2 id="trend">Daily opens</h2>
        @if ($peak)
            <p>Peak of {{ number_format($peak) }} on {{ $peakDay }}</p>
            <svg viewBox="0 0 {{ $days * 12 }} 100" preserveAspectRatio="none" aria-hidden="true">
                @foreach ($daily as $day => $row)
                    @php($height = 100 * $row['opens'] / $peak)
                    <rect x="{{ 12 * $loop->index + 1 }}" y="{{ 100 - $height }}" width="10" height="{{ $height }}" rx="1">
                        <title>{{ $day }} · {{ number_format($row['opens']) }} opens</title>
                    </rect>
                @endforeach
            </svg>
            <div class="axis"><span>{{ $start }}</span><span>Today</span></div>
        @else
            <p>No opens recorded for this period.</p>
        @endif
    </section>
    <div class="reports">
        @if ($tool === null)
            <section>
                <h2 id="tools">Opens by tool</h2>
                <p>Select a tool for daily browser estimates.</p>
                <table aria-labelledby="tools">
                    <thead><tr><th scope="col">Tool</th><th scope="col">Opens</th><th scope="col">Opted in</th></tr></thead>
                    <tbody>
                    @foreach ($ranking as $slug => $row)
                        <tr>
                            <th scope="row"><a href="/admin/analytics/{{ $slug }}?days={{ $days }}">{{ $names[$slug] }}</a></th>
                            <td>{{ number_format($row['opens']) }}</td>
                            <td>{{ number_format($row['opted']) }}</td>
                        </tr>
                    @endforeach
                    </tbody>
                </table>
            </section>
        @endif
        <section>
            <h2 id="days">Daily breakdown</h2>
            @if ($tool !== null)
                <p>Estimates cover opted-in browsers for this tool each day. The same browser can appear on several days. A dash means there were no opted-in opens.</p>
            @endif
            <table aria-labelledby="days">
                <thead><tr>
                    <th scope="col">Date (UTC)</th><th scope="col">Opens</th><th scope="col">Opted in</th>
                    @if ($tool !== null)<th scope="col">Est. browsers</th>@endif
                </tr></thead>
                <tbody>
                @foreach (array_reverse($daily, true) as $day => $row)
                    <tr>
                        <th scope="row">{{ $day }}</th>
                        <td>{{ number_format($row['opens']) }}</td>
                        <td>{{ number_format($row['opted']) }}</td>
                        @if ($tool !== null)<td>{{ $row['browsers'] === null ? '—' : number_format($row['browsers']) }}</td>@endif
                    </tr>
                @endforeach
                </tbody>
            </table>
        </section>
    </div>
</main>
<footer>Opens count online tool page loads that reach the server. Reloads can count again. Today is still in progress.</footer>
</body>
</html>
