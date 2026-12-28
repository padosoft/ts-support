<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Feature\Client\Library\Books\LendBook;

use Padosoft\OpenApi\Data\Data;
use Padosoft\OpenApi\Data\Missing;
use Padosoft\OpenApi\Data\Wire;

final readonly class LendBookBody implements Data
{
    public function __construct(
        #[Wire('member_id')]
        public string $memberId,
        public int $days,
        public string|Missing|null $note = Missing::Value,
    ) {}
}
