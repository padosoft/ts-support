<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Events;

use Padosoft\OpenApi\Data\Data;
use Padosoft\OpenApi\Data\Missing;
use Padosoft\OpenApi\Data\Wire;

final readonly class BookLentData implements Data
{
    public function __construct(
        #[Wire('book_id')]
        public string $bookId,
        #[Wire('member_id')]
        public string $memberId,
        #[Wire('due_on')]
        public string $dueOn,
        public string|Missing|null $note = Missing::Value,
    ) {}
}
